// GET / POST /api/social-media — Multi-platform social media extractor for MailFix.
// Runs 100% natively on Vercel Node.js with zero external servers required:
//   * Instagram Reels, Videos, Photos, Carousels, DASH Audio & Post-based Profile DP:
//     Uses Meta's public Polaris Logged-Out Desktop GraphQL endpoint (same protocol as yt-dlp),
//     plus public embed fallback.
//   * Facebook Videos & Reels:
//     Uses Facebook's public plugins/video.php embed (returns hd_src / sd_src MP4 streams),
//     plus direct/bot meta fallback.
//   * Twitter / X Videos, GIFs & Photos:
//     Uses api.fxtwitter.com with api.vxtwitter.com fallback.
//   * Optional: if YTDLP_API_URL is set (e.g. a second Vercel Python project from /ytdlp-vercel/
//     or /ytdlp-service), delegates extraction to it first.
//   * YouTube URLs are intentionally blocked (HTTP 403) to preserve AdSense compliance.

const { parseBody, getClientIP } = require("./_nim");

const RATE = new Map();
const WINDOW_MS = 60 * 1000;
const MAX_PER_MIN = 20;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BOT_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const IG_APP_ID = "936619743392459";
const IG_DOC_ID_POST = "27130156389949648";
const IG_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Warm-instance cache for Instagram logged-out LSD token + cookies (~10 min)
let igSession = { lsd: "", cookies: {}, expiresAt: 0 };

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
  // Allow bare @username or username for Instagram DP / Stories hints
  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(s) && !s.includes("/")) {
    const username = s.replace(/^@/, "");
    return {
      platform: "instagram",
      subtype: "profile",
      normalizedUrl: `https://www.instagram.com/${username}/`,
      username
    };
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

function makeProxyUrl(mediaUrl, filename, type, inline = false) {
  if (!mediaUrl) return "";
  return `/api/media-proxy?url=${encodeURIComponent(mediaUrl)}&filename=${encodeURIComponent(filename || "mailfix-media")}&type=${encodeURIComponent(type || "video")}${inline ? "&inline=1" : ""}`;
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\\u0026/g, "&")
    .replace(/\\u0025/g, "%")
    .replace(/\\u003C/g, "<")
    .replace(/\\u003E/g, ">")
    .replace(/\\\//g, "/");
}

function sanitizeFileBase(text, fallback) {
  const clean = String(text || "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return clean || fallback || "mailfix-media";
}

function shortcodeToMediaId(shortcode) {
  const s = shortcode.length > 28 ? shortcode.slice(0, -28) : shortcode;
  let id = 0n;
  for (const ch of s) {
    const idx = IG_CHARS.indexOf(ch);
    if (idx === -1) return "";
    id = id * 64n + BigInt(idx);
  }
  return id.toString();
}

function mergeCookies(jar, setCookies) {
  for (const raw of (setCookies || [])) {
    const kv = String(raw).split(";")[0];
    const eq = kv.indexOf("=");
    if (eq > 0) jar[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
}

function cookieHeader(jar) {
  return Object.entries(jar || {}).map(([k, v]) => `${k}=${v}`).join("; ");
}

function pickBestImage(media) {
  const cands = Array.isArray(media?.image_versions2?.candidates) ? media.image_versions2.candidates : [];
  if (!cands.length) return media?.display_uri || "";
  const sorted = [...cands].filter(c => c && c.url).sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  return sorted[0]?.url || "";
}

function extractDashAudioUrl(dashManifest) {
  const xml = String(dashManifest || "");
  if (!xml) return "";
  const repMatches = [...xml.matchAll(/<Representation([^>]*)>([\s\S]*?)<\/Representation>/gi)];
  let best = null;
  for (const m of repMatches) {
    const attrs = m[1] || "";
    const body = m[2] || "";
    if (!/mimeType=["']audio\//i.test(attrs) && !/codecs=["']mp4a/i.test(attrs)) continue;
    const baseMatch = body.match(/<BaseURL>([\s\S]*?)<\/BaseURL>/i);
    if (!baseMatch) continue;
    const url = decodeHtml(baseMatch[1].trim());
    if (!url.startsWith("https://")) continue;
    const bw = parseInt((attrs.match(/bandwidth=["'](\d+)["']/i) || [])[1] || "0", 10);
    if (!best || bw > best.bw) best = { url, bw };
  }
  return best ? best.url : "";
}

// ---------- Priority 1 (Optional): External/Second-Vercel yt-dlp Service ----------
async function tryYtdlpService(info, mode) {
  const base = (process.env.YTDLP_API_URL || "").trim().replace(/\/+$/, "");
  if (!base) return null;
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.YTDLP_API_KEY) headers["X-API-Key"] = process.env.YTDLP_API_KEY.trim();
  const endpoint = /\/api\/extract$/i.test(base) ? base : `${base}/extract`;
  const res = await fetchWithTimeout(endpoint, {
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
    const rawThumb = it.thumbnail || data.thumbnail || "";
    return {
      ...it,
      filename: fn,
      previewUrl: it.type === "image" ? makeProxyUrl(it.url, fn, "image", true) : (rawThumb ? makeProxyUrl(rawThumb, `${baseName}-thumb.jpg`, "image", true) : ""),
      downloadUrl: it.url ? makeProxyUrl(it.url, fn, it.type || "video") : ""
    };
  }).filter(x => x.url) : [];
  const mainThumb = data.thumbnail ? makeProxyUrl(data.thumbnail, `${baseName}-thumb.jpg`, "image", true) : "";
  return {
    ok: true,
    engine: "yt-dlp",
    platform: info.platform,
    subtype: info.subtype,
    title: data.title || "Media Ready",
    author: data.author || "",
    thumbnail: mainThumb,
    items
  };
}

// ---------- Native Twitter / X Extractor (fxtwitter -> vxtwitter) ----------
async function extractTwitter(url) {
  const m = url.match(/(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)\/([^/?#]+)\/status\/(\d+)/i);
  if (!m) {
    return { ok: false, error: "Please paste a valid X / Twitter post URL containing /status/<id>." };
  }
  const [, handle, statusId] = m;

  try {
    const r = await fetchWithTimeout(`https://api.fxtwitter.com/${encodeURIComponent(handle)}/status/${statusId}`, {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }, 9000);
    if (r.ok) {
      const data = await r.json();
      const tw = data?.tweet;
      if (tw) {
        const items = [];
        const baseName = sanitizeFileBase(`${tw.author?.screen_name || handle}-${statusId}`, "twitter");
        const videos = Array.isArray(tw.media?.videos) ? tw.media.videos : [];
        const photos = Array.isArray(tw.media?.photos) ? tw.media.photos : [];
        for (const v of videos) {
          if (v?.url) {
            const isGif = v.type === "gif";
            const ext = "mp4";
            const fn = `${baseName}-${items.length + 1}.${ext}`;
            items.push({
              type: isGif ? "gif" : "video",
              quality: isGif ? "GIF (MP4)" : (v.width && v.height ? `${v.width}×${v.height} MP4` : "HD MP4"),
              ext,
              url: v.url,
              thumbnail: v.thumbnail_url || "",
              previewUrl: v.thumbnail_url || "",
              filename: fn,
              downloadUrl: makeProxyUrl(v.url, fn, "video")
            });
          }
        }
        for (const p of photos) {
          if (p?.url) {
            const ext = /\.png/i.test(p.url) ? "png" : "jpg";
            const fn = `${baseName}-${items.length + 1}.${ext}`;
            items.push({
              type: "image",
              quality: p.width && p.height ? `${p.width}×${p.height} ${ext.toUpperCase()}` : `HD ${ext.toUpperCase()}`,
              ext,
              url: p.url,
              thumbnail: p.url,
              previewUrl: p.url,
              filename: fn,
              downloadUrl: makeProxyUrl(p.url, fn, "image")
            });
          }
        }
        if (items.length) {
          return {
            ok: true,
            engine: "fxtwitter",
            platform: "twitter",
            subtype: "post",
            title: (tw.text || `Post by @${handle}`).slice(0, 140),
            author: tw.author?.screen_name ? `@${tw.author.screen_name}` : `@${handle}`,
            thumbnail: items[0].thumbnail || "",
            items
          };
        }
        return { ok: false, error: "This X / Twitter post does not contain any downloadable video, GIF, or photo." };
      }
    }
  } catch {}

  try {
    const r = await fetchWithTimeout(`https://api.vxtwitter.com/${encodeURIComponent(handle)}/status/${statusId}`, {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }, 9000);
    if (r.ok) {
      const tw = await r.json();
      const media = Array.isArray(tw?.media_extended) ? tw.media_extended : [];
      const baseName = sanitizeFileBase(`${tw.user_screen_name || handle}-${statusId}`, "twitter");
      const items = media.filter(x => x?.url).map((x, idx) => {
        const isVid = x.type === "video" || x.type === "gif";
        const ext = isVid ? "mp4" : "jpg";
        const fn = `${baseName}-${idx + 1}.${ext}`;
        return {
          type: x.type || (isVid ? "video" : "image"),
          quality: x.type === "gif" ? "GIF (MP4)" : (isVid ? "HD MP4" : "HD JPG"),
          ext,
          url: x.url,
          thumbnail: x.thumbnail_url || x.url,
          previewUrl: x.thumbnail_url || x.url,
          filename: fn,
          downloadUrl: makeProxyUrl(x.url, fn, isVid ? "video" : "image")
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

// ---------- Native Instagram Session + Polaris GraphQL Extractor ----------
async function getInstagramSession(force = false) {
  if (!force && igSession.lsd && igSession.cookies?.csrftoken && Date.now() < igSession.expiresAt) {
    return igSession;
  }
  const jar = {};
  const home = await fetchWithTimeout("https://www.instagram.com/", {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    }
  }, 8000);
  mergeCookies(jar, home.headers.getSetCookie ? home.headers.getSetCookie() : []);
  const html = await home.text();
  let lsd = "";
  const eq = html.match(/<script[^>]*id="__eqmc"[^>]*>([\s\S]*?)<\/script>/);
  if (eq) {
    try { lsd = JSON.parse(eq[1]).l || ""; } catch {}
  }
  if (!lsd) lsd = (html.match(/\["LSD",\[\],\{"token":"([^"]+)"/) || [])[1] || "";
  if (lsd && jar.csrftoken) {
    igSession = { lsd, cookies: jar, expiresAt: Date.now() + 10 * 60 * 1000 };
  }
  return { lsd, cookies: jar, expiresAt: igSession.expiresAt };
}

function buildIgMediaItems(product, code, mode) {
  const items = [];
  const seen = new Set();
  const baseName = sanitizeFileBase(`${product?.user?.username || "ig"}-${code}`, "instagram");
  const coverUrl = pickBestImage(product);
  const coverProxy = coverUrl ? makeProxyUrl(coverUrl, `${baseName}-cover.jpg`, "image", true) : "";
  const pushItem = (item) => {
    if (!item.url || seen.has(item.url)) return;
    seen.add(item.url);
    items.push(item);
  };

  // Profile picture (always useful on DP tool; also available as extra card when mode === "profile")
  const dpUrl = product?.user?.hd_profile_pic_url_info?.url || product?.user?.profile_pic_url || "";
  if (mode === "profile" && dpUrl) {
    const fn = `${sanitizeFileBase(product?.user?.username || "instagram", "ig")}-dp.jpg`;
    pushItem({
      type: "image",
      quality: "Profile Picture (DP)",
      ext: "jpg",
      url: dpUrl,
      thumbnail: dpUrl,
      previewUrl: makeProxyUrl(dpUrl, fn, "image", true),
      filename: fn,
      downloadUrl: makeProxyUrl(dpUrl, fn, "image")
    });
  }

  const addUnit = (unit, idxLabel) => {
    const unitThumb = pickBestImage(unit) || coverUrl;
    const unitThumbProxy = unitThumb ? makeProxyUrl(unitThumb, `${baseName}-${idxLabel}-thumb.jpg`, "image", true) : coverProxy;

    // 1. Audio-only DASH stream (if unmuted audio track exists)
    if (mode === "audio") {
      const dashAudio = extractDashAudioUrl(unit?.video_dash_manifest);
      if (dashAudio) {
        const fn = `${baseName}-${idxLabel}-audio.m4a`;
        pushItem({
          type: "audio",
          quality: "Audio Track (M4A)",
          ext: "m4a",
          url: dashAudio,
          thumbnail: unitThumb,
          previewUrl: unitThumbProxy,
          filename: fn,
          downloadUrl: makeProxyUrl(dashAudio, fn, "audio")
        });
      }
    }

    // 2. Progressive video versions (deduplicated)
    const vList = Array.isArray(unit?.video_versions) ? unit.video_versions : [];
    const seenVid = new Set();
    let vCount = 0;
    for (const v of vList) {
      if (!v?.url || seenVid.has(v.url)) continue;
      seenVid.add(v.url);
      vCount++;
      const w = v.width || unit?.original_width || 0;
      const h = v.height || unit?.original_height || 0;
      const label = mode === "audio"
        ? `Video w/ Audio (MP4${w && h ? ` ${w}×${h}` : ""})`
        : (vCount === 1 ? `HD MP4${w && h ? ` (${w}×${h})` : ""}` : `MP4 Stream ${vCount}`);
      const fn = `${baseName}-${idxLabel}${vCount > 1 ? `-${vCount}` : ""}.mp4`;
      pushItem({
        type: "video",
        quality: label,
        ext: "mp4",
        url: v.url,
        thumbnail: unitThumb,
        previewUrl: unitThumbProxy,
        filename: fn,
        downloadUrl: makeProxyUrl(v.url, fn, "video")
      });
    }

    // 3. Highest-resolution photo (if photo unit or no video versions)
    if (!vCount && unitThumb) {
      const fn = `${baseName}-${idxLabel}.jpg`;
      pushItem({
        type: "image",
        quality: "HD JPG",
        ext: "jpg",
        url: unitThumb,
        thumbnail: unitThumb,
        previewUrl: makeProxyUrl(unitThumb, fn, "image", true),
        filename: fn,
        downloadUrl: makeProxyUrl(unitThumb, fn, "image")
      });
    }

    // 4. For audio mode when no separate DASH audio existed, still note MP4 fallback above
    if (mode !== "audio") {
      const dashAudio = extractDashAudioUrl(unit?.video_dash_manifest);
      if (dashAudio) {
        const fn = `${baseName}-${idxLabel}-audio.m4a`;
        pushItem({
          type: "audio",
          quality: "Audio Only (M4A)",
          ext: "m4a",
          url: dashAudio,
          thumbnail: unitThumb,
          previewUrl: unitThumbProxy,
          filename: fn,
          downloadUrl: makeProxyUrl(dashAudio, fn, "audio")
        });
      }
    }
  };

  if (Array.isArray(product?.carousel_media) && product.carousel_media.length) {
    product.carousel_media.forEach((unit, idx) => addUnit(unit, idx + 1));
  } else {
    addUnit(product, 1);
  }

  // If DP wasn't requested first, also skip duplicating it unless it's the only asset
  if (!items.length && dpUrl) {
    const fn = `${sanitizeFileBase(product?.user?.username || "instagram", "ig")}-dp.jpg`;
    pushItem({
      type: "image",
      quality: "Profile Picture (DP)",
      ext: "jpg",
      url: dpUrl,
      thumbnail: dpUrl,
      previewUrl: makeProxyUrl(dpUrl, fn, "image", true),
      filename: fn,
      downloadUrl: makeProxyUrl(dpUrl, fn, "image")
    });
  }

  return { items, coverUrl, coverProxy };
}

async function queryInstagramPolaris(code, mediaId, forceSession = false) {
  const sess = await getInstagramSession(forceSession);
  if (!sess.lsd) return null;
  const r = await fetchWithTimeout("https://www.instagram.com/api/graphql", {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "X-IG-App-ID": IG_APP_ID,
      "X-ASBD-ID": "129477",
      "X-CSRFToken": sess.cookies.csrftoken || "",
      "X-FB-LSD": sess.lsd,
      "X-FB-Friendly-Name": "PolarisLoggedOutDesktopWWWPostRootContentQuery",
      "X-Requested-With": "XMLHttpRequest",
      Referer: `https://www.instagram.com/p/${encodeURIComponent(code)}/`,
      Origin: "https://www.instagram.com",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      Cookie: cookieHeader(sess.cookies)
    },
    body: new URLSearchParams({
      lsd: sess.lsd,
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: "PolarisLoggedOutDesktopWWWPostRootContentQuery",
      server_timestamps: "true",
      variables: JSON.stringify({ media_id: mediaId }),
      doc_id: IG_DOC_ID_POST
    }).toString()
  }, 10000);
  if (!r.ok) return null;
  const json = await r.json();
  return json?.data?.xig_polaris_media?.if_not_gated_logged_out || null;
}

async function extractInstagram(info, mode) {
  if (info.subtype === "stories") {
    return {
      ok: false,
      needsYtdlp: true,
      error: "Instagram Stories require a logged-in Instagram session cookie on Meta's servers — they cannot be read anonymously from any cloud host. You can still download public Reels, Videos, Photos & Carousels directly here without any setup."
    };
  }

  const codeMatch = info.normalizedUrl.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (!codeMatch) {
    if (info.subtype === "profile") {
      return {
        ok: false,
        needsYtdlp: false,
        error: "Instagram blocks anonymous @username lookups on cloud IPs. Tip: paste any public Post or Reel link from that account instead — MailFix will extract the creator's profile picture directly!"
      };
    }
    return { ok: false, error: "Please paste a valid public Instagram Reel, Post, TV, or Photo link." };
  }

  const code = codeMatch[1];
  const mediaId = shortcodeToMediaId(code);

  // Strategy 1: Meta's Polaris Logged-Out GraphQL endpoint (same as yt-dlp)
  if (mediaId) {
    try {
      let product = await queryInstagramPolaris(code, mediaId, false);
      if (!product && igSession.expiresAt > 0) {
        product = await queryInstagramPolaris(code, mediaId, true);
      }
      if (product) {
        const { items, coverUrl, coverProxy } = buildIgMediaItems(product, code, mode);
        if (items.length) {
          const caption = String(product?.caption?.text || `Instagram Post (${code})`).replace(/\s+/g, " ").trim().slice(0, 160);
          const author = product?.user?.username ? `@${product.user.username}` : "";
          const audioMuted = product?.has_audio === false && mode === "audio";
          return {
            ok: true,
            engine: "ig-graphql",
            platform: "instagram",
            subtype: info.subtype,
            title: caption,
            author,
            thumbnail: coverProxy || coverUrl,
            note: audioMuted ? "Instagram reports this video has no active audio track (muted/silent)." : "",
            items
          };
        }
      }
    } catch {}
  }

  // Strategy 2: Public Embed HTML fallback
  const embedUrl = `https://www.instagram.com/p/${encodeURIComponent(code)}/embed/captioned/`;
  try {
    const r = await fetchWithTimeout(embedUrl, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9"
      }
    }, 8500);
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
            previewUrl: "",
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
            previewUrl: makeProxyUrl(iurl, fn, "image", true),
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
        const thumbProxy = thumb ? makeProxyUrl(thumb, `mailfix-ig-${code}-thumb.jpg`, "image", true) : "";
        items.forEach(it => {
          if (!it.thumbnail) it.thumbnail = thumb;
          if (!it.previewUrl) it.previewUrl = thumbProxy;
        });
        return {
          ok: true,
          engine: "ig-embed",
          platform: "instagram",
          subtype: info.subtype,
          title: caption,
          author: authorMatch ? `@${authorMatch[1].trim()}` : "",
          thumbnail: thumbProxy,
          items
        };
      }
    }
  } catch {}

  return {
    ok: false,
    needsYtdlp: false,
    error: "This Instagram post could not be fetched. It may be private, age-restricted, deleted, or temporarily rate-limited by Instagram."
  };
}

// ---------- Native Facebook Extractor (plugins/video.php + Meta fallback) ----------
function parseFacebookHtml(html, fallbackTitle, baseNameFallback) {
  const items = [];
  const seen = new Set();
  const hdPatterns = [
    /"hd_src"\s*:\s*"([^"]+)"/,
    /"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
    /"browser_native_hd_url"\s*:\s*"([^"]+)"/,
    /"playable_url_quality_hd"\s*:\s*"([^"]+)"/,
    /property="og:video:secure_url"\s+content="([^"]+)"/i
  ];
  const sdPatterns = [
    /"sd_src"\s*:\s*"([^"]+)"/,
    /"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
    /"browser_native_sd_url"\s*:\s*"([^"]+)"/,
    /"playable_url"\s*:\s*"([^"]+)"/,
    /property="og:video"\s+content="([^"]+)"/i
  ];

  const matchFirst = (patterns) => {
    for (const re of patterns) {
      const m = html.match(re);
      if (m && m[1]) {
        const cleaned = decodeHtml(m[1]);
        if (cleaned.startsWith("https://")) return cleaned;
      }
    }
    return "";
  };

  const rawTitle = decodeHtml(
    (html.match(/property="og:title"\s+content="([^"]+)"/i) || [])[1]
    || (html.match(/"title"\s*:\s*\{"text":"([^"]+)"/) || [])[1]
    || (html.match(/"description"\s*:\s*"([^"]{4,140})"/) || [])[1]
    || fallbackTitle
    || "Facebook Video"
  ).replace(/ \| Facebook$/i, "").trim().slice(0, 140);

  const rawThumb = decodeHtml(
    (html.match(/property="og:image"\s+content="([^"]+)"/i) || [])[1]
    || (html.match(/"preferred_thumbnail"\s*:\s*\{"image"\s*:\s*\{"uri":"([^"]+)"/) || [])[1]
    || (html.match(/"thumbnailImage"\s*:\s*\{"uri":"([^"]+)"/) || [])[1]
    || (html.match(/https:\\\/\\\/scontent[^"\\]+/) || [])[0]
    || ""
  );
  const validThumb = rawThumb.startsWith("https://") && /\.(?:jpg|jpeg|png|webp)/i.test(rawThumb) ? rawThumb : "";
  const thumbProxy = validThumb ? makeProxyUrl(validThumb, `${baseNameFallback}-thumb.jpg`, "image", true) : "";
  const baseName = sanitizeFileBase(rawTitle, baseNameFallback || "fb-video");

  const hdUrl = matchFirst(hdPatterns);
  const sdUrl = matchFirst(sdPatterns);
  if (hdUrl && !seen.has(hdUrl)) {
    seen.add(hdUrl);
    const fn = `${baseName}-hd.mp4`;
    items.push({
      type: "video",
      quality: "HD MP4",
      ext: "mp4",
      url: hdUrl,
      thumbnail: validThumb,
      previewUrl: thumbProxy,
      filename: fn,
      downloadUrl: makeProxyUrl(hdUrl, fn, "video")
    });
  }
  if (sdUrl && !seen.has(sdUrl)) {
    seen.add(sdUrl);
    const fn = `${baseName}-sd.mp4`;
    items.push({
      type: "video",
      quality: "SD MP4",
      ext: "mp4",
      url: sdUrl,
      thumbnail: validThumb,
      previewUrl: thumbProxy,
      filename: fn,
      downloadUrl: makeProxyUrl(sdUrl, fn, "video")
    });
  }
  return { items, title: rawTitle, thumbnail: thumbProxy || validThumb };
}

async function extractFacebook(info) {
  let targetUrl = info.normalizedUrl;

  // Resolve short fb.watch / fb.com links first
  if (/fb\.watch|\/share\//i.test(targetUrl)) {
    try {
      const rr = await fetchWithTimeout(targetUrl, {
        method: "GET",
        headers: { "User-Agent": BOT_UA },
        redirect: "follow"
      }, 6500);
      if (rr.url && rr.url.includes("facebook.com")) targetUrl = rr.url;
    } catch {}
  }

  // Candidate URLs to pass into Facebook's public video embed plugin
  const candidates = [targetUrl];
  const reelId = targetUrl.match(/\/reel\/(\d+)/i)?.[1];
  const vidId = targetUrl.match(/[?&]v=(\d+)/i)?.[1] || targetUrl.match(/\/videos\/(\d+)/i)?.[1];
  if (reelId) candidates.push(`https://www.facebook.com/watch/?v=${reelId}`);
  if (vidId && !candidates.includes(`https://www.facebook.com/watch/?v=${vidId}`)) {
    candidates.push(`https://www.facebook.com/watch/?v=${vidId}`);
  }

  // Strategy 1: Public plugins/video.php embed (returns real hd_src / sd_src MP4 links)
  for (const cand of candidates) {
    try {
      const pluginUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(cand)}&show_text=false`;
      const r = await fetchWithTimeout(pluginUrl, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9"
        }
      }, 9000);
      if (r.ok) {
        const html = await r.text();
        const parsed = parseFacebookHtml(html, "Facebook Video", reelId || vidId || "fb-video");
        if (parsed.items.length) {
          return {
            ok: true,
            engine: "fb-plugin",
            platform: "facebook",
            subtype: info.subtype,
            title: parsed.title,
            author: "",
            thumbnail: parsed.thumbnail,
            items: parsed.items
          };
        }
      }
    } catch {}
  }

  // Strategy 2: Direct page meta fallback
  for (const ua of [UA, BOT_UA]) {
    try {
      const r = await fetchWithTimeout(targetUrl, {
        headers: { "User-Agent": ua, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" },
        redirect: "follow"
      }, 8000);
      if (r.ok) {
        const html = await r.text();
        const parsed = parseFacebookHtml(html, "Facebook Video", reelId || vidId || "fb-video");
        if (parsed.items.length) {
          return {
            ok: true,
            engine: "fb-meta",
            platform: "facebook",
            subtype: info.subtype,
            title: parsed.title,
            author: "",
            thumbnail: parsed.thumbnail,
            items: parsed.items
          };
        }
      }
    } catch {}
  }

  return {
    ok: false,
    needsYtdlp: false,
    error: "Could not fetch this Facebook video. Make sure the video or Reel is set to Public (not Friends-only or Group-restricted)."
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

  // 1. Optional external/second-Vercel yt-dlp service if configured
  if (process.env.YTDLP_API_URL) {
    try {
      const ytdlpResult = await tryYtdlpService(info, mode);
      if (ytdlpResult && ytdlpResult.items && ytdlpResult.items.length) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json(ytdlpResult);
      }
    } catch {
      // Fall through cleanly to native Vercel extractors!
    }
  }

  // 2. Native zero-config Vercel extractors
  let result;
  if (info.platform === "twitter") result = await extractTwitter(info.normalizedUrl);
  else if (info.platform === "instagram") result = await extractInstagram(info, mode);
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
