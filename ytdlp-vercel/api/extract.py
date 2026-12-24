"""Optional Vercel-only Python yt-dlp endpoint (for cookie-auth Instagram Stories).
Deploy ONLY the ytdlp-vercel/ subfolder as a separate free project on Vercel if desired.
Env vars (Vercel Project Settings):
  YTDLP_API_KEY       (optional secret token matched against X-API-Key)
  YTDLP_COOKIES_B64   (optional base64 Netscape cookies.txt for IG Stories)
  YTDLP_PROXY_URL     (optional HTTP/SOCKS proxy URL)
YouTube URLs are strictly blocked for AdSense compliance.
"""
import base64
import json
import os
import tempfile
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse

import yt_dlp

ALLOWED_HOSTS = {
    "instagram.com", "ddinstagram.com",
    "facebook.com", "fb.watch", "fb.com",
    "twitter.com", "x.com", "fxtwitter.com", "vxtwitter.com",
}
API_KEY = os.environ.get("YTDLP_API_KEY", "").strip()
PROXY_URL = os.environ.get("YTDLP_PROXY_URL", "").strip()
COOKIES_PATH = None

_raw_b64 = os.environ.get("YTDLP_COOKIES_B64", "").strip()
if _raw_b64:
    try:
        fd, path = tempfile.mkstemp(prefix="ytdlp_cookies_", suffix=".txt")
        with os.fdopen(fd, "wb") as f:
            f.write(base64.b64decode(_raw_b64))
        COOKIES_PATH = path
    except Exception:
        COOKIES_PATH = None


def is_allowed_url(raw_url: str) -> bool:
    try:
        u = urlparse(raw_url)
    except Exception:
        return False
    if u.scheme not in ("http", "https"):
        return False
    host = (u.hostname or "").lower().removeprefix("www.").removeprefix("m.").removeprefix("mobile.")
    return any(host == h or host.endswith("." + h) for h in ALLOWED_HOSTS)


def _send_json(handler: BaseHTTPRequestHandler, status: int, payload: dict):
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        return _send_json(self, 200, {
            "ok": True,
            "ytdlp_version": yt_dlp.version.__version__,
            "cookies": bool(COOKIES_PATH),
        })

    def do_POST(self):
        if API_KEY and self.headers.get("X-API-Key") != API_KEY:
            return _send_json(self, 401, {"detail": "Invalid API key"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
        except Exception:
            return _send_json(self, 400, {"detail": "Invalid JSON body"})

        url = str(data.get("url") or "").strip()
        if not is_allowed_url(url):
            return _send_json(self, 400, {"detail": "Unsupported platform URL (YouTube is disabled)."})

        opts = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "extract_flat": False,
            "socket_timeout": 12,
        }
        if COOKIES_PATH:
            opts["cookiefile"] = COOKIES_PATH
        if PROXY_URL:
            opts["proxy"] = PROXY_URL

        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
        except Exception as exc:
            return _send_json(self, 422, {"detail": f"Extraction failed: {str(exc)[:220]}"})

        entries = info.get("entries") if isinstance(info, dict) and info.get("entries") else [info]
        items = []
        title = (info.get("title") if isinstance(info, dict) else "") or "Media Ready"
        author = (info.get("uploader") if isinstance(info, dict) else "") or ""
        thumb = (info.get("thumbnail") if isinstance(info, dict) else "") or ""

        for entry in entries:
            if not isinstance(entry, dict):
                continue
            e_thumb = entry.get("thumbnail") or thumb
            if entry.get("url"):
                ext = entry.get("ext") or "mp4"
                is_img = ext.lower() in ("jpg", "jpeg", "png", "webp")
                is_aud = ext.lower() in ("m4a", "mp3", "opus", "ogg")
                items.append({
                    "type": "image" if is_img else ("audio" if is_aud else "video"),
                    "quality": "Original " + ext.upper(),
                    "ext": ext,
                    "url": entry["url"],
                    "thumbnail": e_thumb,
                })
                continue
            for fmt in reversed(entry.get("formats") or []):
                f_url = fmt.get("url")
                if not f_url or not f_url.startswith("https://"):
                    continue
                if fmt.get("vcodec") != "none" and fmt.get("acodec") != "none":
                    h = fmt.get("height")
                    items.append({
                        "type": "video",
                        "quality": f"{h}p MP4" if h else "HD MP4",
                        "ext": fmt.get("ext") or "mp4",
                        "url": f_url,
                        "thumbnail": e_thumb,
                    })
                    break

        return _send_json(self, 200, {
            "title": str(title)[:140],
            "author": str(author)[:80],
            "thumbnail": thumb,
            "items": items[:12],
        })
