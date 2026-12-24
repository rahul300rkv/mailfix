"""
MailFix yt-dlp Extraction Microservice (FastAPI + yt-dlp)
Deploy on Railway, Render, Fly.io, Oracle Cloud, or any Docker host, then set:
  YTDLP_API_URL=https://your-service-domain
  YTDLP_API_KEY=your-secret-token
in Vercel Project Settings -> Environment Variables.

Optional cookies support for Instagram Stories / login-gated Reels:
  YTDLP_COOKIES_B64=<base64-encoded Netscape cookies.txt>
"""
import base64
import os
import tempfile
from urllib.parse import urlparse

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
import yt_dlp

app = FastAPI(title="MailFix yt-dlp Service", version="1.0.0")

API_KEY = os.environ.get("YTDLP_API_KEY", "").strip()
ALLOWED_HOSTS = (
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "fb.com",
    "twitter.com",
    "x.com",
)


def prepare_cookies_file():
    raw_b64 = os.environ.get("YTDLP_COOKIES_B64", "").strip()
    if not raw_b64:
        return None
    try:
        data = base64.b64decode(raw_b64)
        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".txt")
        tmp.write(data)
        tmp.close()
        return tmp.name
    except Exception:
        return None


COOKIES_PATH = prepare_cookies_file()


class ExtractRequest(BaseModel):
    url: str
    platform: str | None = None
    subtype: str | None = None
    mode: str | None = "video"


def is_allowed_url(raw_url: str) -> bool:
    try:
        u = urlparse(raw_url)
    except Exception:
        return False
    if u.scheme not in ("http", "https"):
        return False
    host = (u.hostname or "").lower().replace("www.", "").replace("m.", "")
    return any(host == h or host.endswith("." + h) for h in ALLOWED_HOSTS)


@app.get("/health")
def health():
    return {"ok": True, "ytdlp_version": yt_dlp.version.__version__, "cookies": bool(COOKIES_PATH)}


@app.post("/extract")
def extract(req: ExtractRequest, x_api_key: str | None = Header(default=None)):
    if API_KEY and x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid API key")

    url = req.url.strip()
    if not is_allowed_url(url):
        raise HTTPException(status_code=400, detail="Unsupported platform URL (YouTube is disabled).")

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "extract_flat": False,
        "socket_timeout": 15,
        "noplaylist": False,
    }
    if COOKIES_PATH:
        ydl_opts["cookiefile"] = COOKIES_PATH

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Extraction failed: {str(exc)[:220]}")

    entries = info.get("entries") if isinstance(info, dict) and info.get("entries") else [info]
    items = []

    for entry in entries:
        if not entry:
            continue
        formats = entry.get("formats") or []
        thumb = entry.get("thumbnail") or ""
        duration = entry.get("duration")

        # Pick best audio-only stream if requested
        if req.mode == "audio":
            audio_fmts = [f for f in formats if f.get("acodec") not in (None, "none") and f.get("vcodec") in (None, "none") and f.get("url")]
            audio_fmts.sort(key=lambda f: f.get("abr") or f.get("tbr") or 0, reverse=True)
            if audio_fmts:
                best = audio_fmts[0]
                items.append({
                    "type": "audio",
                    "quality": f"{int(best.get('abr') or 128)} kbps {str(best.get('ext') or 'm4a').upper()}",
                    "ext": best.get("ext") or "m4a",
                    "url": best["url"],
                    "thumbnail": thumb,
                    "duration": duration,
                })
                continue

        # Pick best progressive MP4 (video + audio) first
        prog_mp4 = [
            f for f in formats
            if f.get("url") and f.get("vcodec") not in (None, "none") and f.get("acodec") not in (None, "none")
        ]
        prog_mp4.sort(key=lambda f: (f.get("ext") == "mp4", f.get("height") or 0, f.get("tbr") or 0), reverse=True)

        if prog_mp4:
            best = prog_mp4[0]
            h = best.get("height")
            items.append({
                "type": "video",
                "quality": f"{h}p MP4" if h else "HD MP4",
                "ext": best.get("ext") or "mp4",
                "url": best["url"],
                "thumbnail": thumb,
                "duration": duration,
            })
        elif entry.get("url"):
            ext = entry.get("ext") or "jpg"
            is_img = ext.lower() in ("jpg", "jpeg", "png", "webp")
            items.append({
                "type": "image" if is_img else "video",
                "quality": f"Original {ext.upper()}",
                "ext": ext,
                "url": entry["url"],
                "thumbnail": thumb or (entry["url"] if is_img else ""),
                "duration": duration,
            })

    if not items:
        raise HTTPException(status_code=422, detail="No downloadable streams found for this URL.")

    return {
        "title": info.get("title") or info.get("description", "")[:120] or "Media Download",
        "author": info.get("uploader") or info.get("channel") or "",
        "thumbnail": info.get("thumbnail") or items[0].get("thumbnail", ""),
        "duration": info.get("duration"),
        "items": items,
    }
