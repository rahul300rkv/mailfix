// GET / POST /api/social-media — Multi-platform social media extractor for MailFix.
// - If YTDLP_API_URL is configured (self-hosted /ytdlp-service), delegates extraction to yt-dlp.
// - Built-in zero-config native extractors:
//     * Twitter / X: api.fxtwitter.com with api.vxtwitter.com fallback (works directly on Vercel)
//     * Instagram / Facebook: best-effort public embed / meta extraction; clearly explains
//       when Meta login-walls anonymous datacenter IPs and YTDLP_API_URL is needed.
// - YouTube URLs are intentionally disallowed to keep AdSense/policy compliance.
const { parseBody, getClientIP } = require("./_nim");

const RATE = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_PER_MIN = 20;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function checkRate(ip) {
  const now = Date.now();
  const cur = RATE.get(ip);
  if (!cur || now - cur.start > WINDOW_MS) {
    RATE.set(ip, { start: now, count: 1 });
    return true;
  }
  if (cur.count >= MAX_PER_MIN) return false;
  cur.count++;
  return true;
}

function detectPlatform(rawUrl) {
  const s = String(rawUrl || "").trim();
  // Allow bare @username or username for Instagram profile DP tool
  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(s) && !s.includes("/")) {
    return { platform: "instagram", subtype: "profile", normalizedUrl: `https://www.instagram.com/${s.replace(/^@/, "")}/`, username: s.replace(/^@/, "") };
  }
  let u;
  try {
    u = new URL(s.startsWith("http") ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^mobile\./, "");

  if (host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com") {
    return { platform: "blocked", reason: "YouTube downloads are not supported on MailFix." };
  }
  if (host === "twitter.com" || host === "x.com" || host === "fxtwitter.com" || host === "vxtwitter.com") {
    return { platform: "twitter", subtype: "post", normalizedUrl: u.toString() };
  }
  if (host === "instagram.com" || host === "ddinstagram.com") {
    const p = u.pathname;
    let subtype = "post";
    if (/^\/stories\//i.test(p)) subtype = "stories";
    else if (/^\/reels?\//i.test(p)) subtype = "reel";
    else if (/^\/p\//i.test(p) || /^\/tv\//i.test(p)) subtype = "post";
    else if (/^\/[a-zA-Z0-9._]+\/?$/.test(p)) subtype = "profile";
    return { platform: "instagram", subtype, normalizedUrl: u.toString() };
  }
  if (host === "facebook.com" || host === "fb.watch" || host === "fb.com") {
    return { platform: "facebook", subtype: /\/reel\//i.test(u.pathname) ? "reel" : "video", normalizedUrl: u.toString() };
  }
  return null;
}

async function fetchWithTimeout(url, opts = {}, ms = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function makeProxyUrl(mediaUrl, filename, type) {
  if (!mediaUrl) return "";
  return `/api/media-proxy?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(filename || "mailfix-media")}&type=${encodeURIComponent(type || "video")}`;
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\\u0026/g, "&")
    .replace(/\\\//g, "/");
}

function sanitizeFileBase(text, fallback) {
  const clean = String(text || "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return clean || fallback || "mailfix-media";
}

// ---------- Priority 1: Self-hosted yt-dlp microservice ----------
async function tryYtdlpService(info, mode) {
  const base = (process.env.YTDLP_API_URL || "").trim().replace(/\/+$/, "");
  if (!base) return null;
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.YTDLP_API_KEY) headers["X-API-Key"] = process.env.YTDLP_API_KEY.trim();

  const res = await fetchWithTimeout(`${base}/extract`, {
    method: "POST",
    headers,
    body: JSON.stringify({ url: info.normalizedUrl, platform: info.platform, subtype: info.subtype, mode: mode || "video" })
  }, 22000);

  if (!res.ok) {
    let errText = "";
    try { errText = (await res.json())?.detail || ""; } catch {}
    throw new Error(errText || `yt-dlp service returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const baseName = sanitizeFileBase(data.title || data.author, info.platform);
  const items = Array.isArray(data.items) ? data.items.map((it, idx) => {
    const ext = it.ext || (it.type === "audio" ? "mp3" : it.type === "image" ? "jpg" : "mp4");
    const fn = `${baseName}-${idx + 1}.${ext}`;
    return {
      ...it,
      filename: fn,
      downloadUrl: it.url ? makeProxyUrl(it.url, fn, it.type || "video") : ""
    };
  }) : [];
  return {
    ok: true,
    engine: "yt-dlp",
    platform: info.platform,
    subtype: info.subtype,
    title: data.title || `${info.platform} media`,
    author: data.author || "",
    thumbnail: data.thumbnail || (items[0] && items[0].thumbnail) || "",
    duration: data.duration || null,
    items
  };
}

// ---------- Native Twitter / X Extractor (fxtwitter + vxtwitter) ----------
async function extractTwitter(rawUrl) {
  const m = rawUrl.match(/(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)\/([^/]+)\/status\/(\d+)/i);
  if (!m) {
    return { ok: false, error: "Please paste a valid X / Twitter post URL containing /status/ID." };
  }
  const [, handle, id] = m;

  // 1) Try api.fxtwitter.com
  try {
    const r = await fetchWithTimeout(`https://api.fxtwitter.com/${encodeURIComponent(handle)}/status/${encodeURIComponent(id)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }, 8000);
    if (r.ok) {
      const data = await r.json();
      const tw = data?.tweet;
      if (tw) {
        const items = [];
        const baseName = sanitizeFileBase(`${tw.author?.screen_name || handle}-${id}`, `x-${id}`);
        const mediaAll = tw.media?.all || [];
        mediaAll.forEach((med, i) => {
          if (med.type === "video" || med.type === "gif") {
            const fn = `${baseName}-${i + 1}.mp4`;
            items.push({
              type: med.type === "gif" ? "gif" : "video",
              quality: med.width && med.height ? `${med.width}×${med.height} MP4` : "HD MP4",
              ext: "mp4",
              url: med.url,
              thumbnail: med.thumbnail_url || "",
              duration: med.duration || null,
              filename: fn,
              downloadUrl: makeProxyUrl(med.url, fn, "video")
            });
          } else if (med.type === "photo") {
            const fn = `${baseName}-${i + 1}.jpg`;
            items.push({
              type: "image",
              quality: med.width && med.height ? `${med.width}×${med.height} JPG` : "Original JPG",
              ext: "jpg",
              url: med.url,
              thumbnail: med.url,
              filename: fn,
              downloadUrl: makeProxyUrl(med.url, fn, "image")
            });
          }
        });
        if (items.length) {
          return {
            ok: true,
            engine: "fxtwitter",
            platform: "twitter",
            subtype: "post",
            title: (tw.text || `Post by @${handle}`).slice(0, 140),
            author: tw.author?.screen_name ? `@${tw.author.screen_name}` : `@${handle}`,
            thumbnail: items[0].thumbnail || items[0].url,
            duration: items[0].duration || null,
            items
          };
        }
        return { ok: false, error: "This X / Twitter post does not contain any downloadable video, GIF, or photo." };
      }
    }
  } catch {}

  // 2) Fallback: api.vxtwitter.com
  try {
    const r = await fetchWithTimeout(`https://api.vxtwitter.com/${encodeURIComponent(handle)}/status/${encodeURIComponent(id)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }, 8000);
    if (r.ok) {
      const tw = await r.json();
      const baseName = sanitizeFileBase(`${tw.user_screen_name || handle}-${id}`, `x-${id}`);
      const items = (tw.media_extended || []).map((med, i) => {
        const isVid = med.type === "video" || med.type === "gif";
        const ext = isVid ? "mp4" : "jpg";
        const fn = `${baseName}-${i + 1}.${ext}`;
        return {
          type: isVid ? "video" : "image",
          quality: med.size?.width && med.size?.height ? `${med.size.width}×${med.size.height} ${ext.toUpperCase()}` : ext.toUpperCase(),
          ext,
          url: med.url,
          thumbnail: med.thumbnail_url || med.url,
          duration: med.duration_millis ? Math.round(med.duration_millis / 1000) : null,
          filename: fn,
          downloadUrl: makeProxyUrl(med.url, fn, isVid ? "video" : "image")
        };
      });
      if (items.length) {
        return {
          ok: true,
          engine: "vxtwitter",
          platform: "twitter",
          subtype: "post",
          title: (tw.text || `Post by @${handle}`).slice(0, 140),
          author: tw.user_screen_name ? `@${tw.user_screen_name}` : `@${handle}`,
          thumbnail: items[0].thumbnail,
          items
        };
      }
    }
  } catch {}

  return { ok: false, error: "Could not fetch media from this X / Twitter post. Make sure the account is public." };
}

// ---------- Best-effort Native Instagram Embed Extractor ----------
async function extractInstagram(info) {
  if (info.subtype === "stories") {
    return {
      ok: false,
      needsYtdlp: true,
      error: "Instagram Stories require a self-hosted yt-dlp backend (set YTDLP_API_URL in Vercel) with optional cookies, because Meta requires authentication for Stories."
    };
  }
  const codeMatch = info.normalizedUrl.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (codeMatch) {
    const code = codeMatch[1];
    const embedUrl = `https://www.instagram.com/p/${encodeURIComponent(code)}/embed/captioned/`;
    try {
      const r = await fetchWithTimeout(embedUrl, {
        headers: {
          "User-Agent": UA,
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9"
        }
      }, 9000);
      if (r.ok) {
        const html = await r.text();
        const items = [];
        const seen = new Set();

        const videoMatches = [...html.matchAll(/"video_url"\s*:\s*"([^"]+)"/g), ...html.matchAll(/<video[^>]+src="([^"]+)"/gi)];
        for (const m of videoMatches) {
          const vurl = decodeHtml(m[1]);
          if (vurl.startsWith("https://") && !seen.has(vurl)) {
            seen.add(vurl);
            const fn = `mailfix-ig-${code}-${items.length + 1}.mp4`;
            items.push({
              type: "video",
              quality: "HD MP4",
              ext: "mp4",
              url: vurl,
              thumbnail: "",
              filename: fn,
              downloadUrl: makeProxyUrl(vurl, fn, "video")
            });
          }
        }

        const imgMatches = [
          ...html.matchAll(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/gi),
          ...html.matchAll(/"display_url"\s*:\s*"([^"]+)"/g)
        ];
        for (const m of imgMatches) {
          const iurl = decodeHtml(m[1]);
          if (iurl.startsWith("https://") && !seen.has(iurl)) {
            seen.add(iurl);
            const fn = `mailfix-ig-${code}-${items.length + 1}.jpg`;
            items.push({
              type: "image",
              quality: "HD JPG",
              ext: "jpg",
              url: iurl,
              thumbnail: iurl,
              filename: fn,
              downloadUrl: makeProxyUrl(iurl, fn, "image")
            });
          }
        }

        const authorMatch = html.match(/class="UsernameText"[^>]*>([^<]+)</i);
        const capMatch = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
        const caption = capMatch ? decodeHtml(capMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 160) : `Instagram Post (${code})`;

        if (items.length) {
          const thumb = items.find(x => x.type === "image")?.url || "";
          items.forEach(it => { if (!it.thumbnail) it.thumbnail = thumb; });
          return {
            ok: true,
            engine: "ig-embed",
            platform: "instagram",
            subtype: info.subtype,
            title: caption,
            author: authorMatch ? `@${authorMatch[1].trim()}` : "",
            thumbnail: thumb,
            items
          };
        }
      }
    } catch {}
  }

  return {
    ok: false,
    needsYtdlp: true,
    error: "Instagram blocked direct serverless preview for this URL. Connect the included /ytdlp-service backend (set YTDLP_API_URL in Vercel) for reliable Instagram Reels, Videos, Photos, Stories & HD Profile DP downloads."
  };
}

// ---------- Best-effort Native Facebook Meta Extractor ----------
async function extractFacebook(info) {
  try {
    const r = await fetchWithTimeout(info.normalizedUrl, {
      headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
      redirect: "follow"
    }, 9000);
    if (r.ok) {
      const html = await r.text();
      const items = [];
      const hd = html.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/) || html.match(/"hd_src"\s*:\s*"([^"]+)"/) || html.match(/property="og:video:secure_url"\s+content="([^"]+)"/i);
      const sd = html.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/) || html.match(/"sd_src"\s*:\s*"([^"]+)"/) || html.match(/property="og:video"\s+content="([^"]+)"/i);
      const thumb = decodeHtml((html.match(/property="og:image"\s+content="([^"]+)"/i) || [])[1] || "");
      const title = decodeHtml((html.match(/property="og:title"\s+content="([^"]+)"/i) || [])[1] || "Facebook Video").slice(0, 140);

      if (hd && hd[1]) {
        const u = decodeHtml(hd[1]);
        const fn = `${sanitizeFileBase(title, "fb-video")}-hd.mp4`;
        items.push({ type: "video", quality: "HD MP4", ext: "mp4", url: u, thumbnail: thumb, filename: fn, downloadUrl: makeProxyUrl(u, fn, "video") });
      }
      if (sd && sd[1]) {
        const u = decodeHtml(sd[1]);
        if (!items.some(x => x.url === u)) {
          const fn = `${sanitizeFileBase(title, "fb-video")}-sd.mp4`;
          items.push({ type: "video", quality: "SD MP4", ext: "mp4", url: u, thumbnail: thumb, filename: fn, downloadUrl: makeProxyUrl(u, fn, "video") });
        }
      }
      if (items.length) {
        return { ok: true, engine: "fb-meta", platform: "facebook", subtype: info.subtype, title, author: "", thumbnail: thumb, items };
      }
    }
  } catch {}

  return {
    ok: false,
    needsYtdlp: true,
    error: "Facebook returned a login wall for this datacenter request. Connect the included /ytdlp-service backend (set YTDLP_API_URL in Vercel) for reliable HD Facebook Video & Reel downloads."
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }
  if (!checkRate(getClientIP(req))) {
    return res.status(429).json({ ok: false, error: "Too many requests. Please wait a minute and try again." });
  }
  const input = req.method === "POST" ? (parseBody(req) || {}) : (req.query || {});
  const rawUrl = String(input.url || "").trim();
  const mode = String(input.mode || "video").trim().toLowerCase();
  if (!rawUrl) {
    return res.status(400).json({ ok: false, error: "Please paste a valid Instagram, Facebook, or X / Twitter link." });
  }

  const info = detectPlatform(rawUrl);
  if (!info) {
    return res.status(400).json({ ok: false, error: "Unsupported URL. Please enter a public Instagram, Facebook, or X (Twitter) link." });
  }
  if (info.platform === "blocked") {
    return res.status(403).json({ ok: false, error: info.reason });
  }

  // 1. Prefer self-hosted yt-dlp microservice whenever YTDLP_API_URL is configured
  if (process.env.YTDLP_API_URL) {
    try {
      const ytdlpResult = await tryYtdlpService(info, mode);
      if (ytdlpResult && ytdlpResult.items && ytdlpResult.items.length) {
        return res.status(200).json(ytdlpResult);
      }
    } catch (err) {
      // Fall through to native extractor on Twitter/X or return clear yt-dlp error
      if (info.platform !== "twitter") {
        return res.status(502).json({ ok: false, engine: "yt-dlp", error: err.message || "yt-dlp backend could not extract this URL." });
      }
    }
  }

  // 2. Native zero-config extractors
  let result;
  if (info.platform === "twitter") result = await extractTwitter(info.normalizedUrl);
  else if (info.platform === "instagram") result = await extractInstagram(info);
  else if (info.platform === "facebook") result = await extractFacebook(info);

  if (!result || !result.ok) {
    return res.status(result?.needsYtdlp ? 503 : 422).json({
      ok: false,
      platform: info.platform,
      needsYtdlp: Boolean(result?.needsYtdlp),
      ytdlpConfigured: Boolean(process.env.YTDLP_API_URL),
      error: result?.error || "Could not extract downloadable media from this link."
    });
  }

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json(result);
};
