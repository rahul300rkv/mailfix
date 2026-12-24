// GET /api/media-proxy — Domain-allowlisted streaming proxy for social media downloads.
// Prevents CORS errors and sets Content-Disposition: attachment with a clean filename.
const { Readable } = require("node:stream");

const ALLOWED_SUFFIXES = [
  "cdninstagram.com",
  "fbcdn.net",
  "fbsbx.com",
  "twimg.com",
  "instagram.com",
  "facebook.com"
];

function isAllowedHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return ALLOWED_SUFFIXES.some(s => h === s || h.endsWith("." + s));
}

function safeFilename(raw) {
  const cleaned = String(raw || "mailfix-media.mp4")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || "mailfix-media.mp4";
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).send("Method Not Allowed");
  }
  const rawUrl = String(req.query?.url || "").trim();
  const filename = safeFilename(req.query?.filename);
  const inline = req.query?.inline === "1";

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return res.status(400).send("Invalid media URL");
  }
  if (parsed.protocol !== "https:" || !isAllowedHost(parsed.hostname)) {
    return res.status(403).send("Host not permitted");
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Referer": parsed.hostname.includes("twimg.com") ? "https://x.com/" : "https://www.instagram.com/"
      },
      redirect: "follow"
    });
    try {
      if (upstream.url) {
        const finalUrl = new URL(upstream.url);
        if (finalUrl.protocol !== "https:" || !isAllowedHost(finalUrl.hostname)) {
          return res.status(403).send("Redirect host not permitted");
        }
      }
    } catch {
      return res.status(403).send("Invalid redirect target");
    }
    if (!upstream.ok || !upstream.body) {
      return res.status(upstream.status || 502).send("Upstream media unavailable");
    }

    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    const contentLength = upstream.headers.get("content-length");
    res.setHeader("Content-Type", contentType);
    if (contentLength) res.setHeader("Content-Length", contentLength);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${filename}"`);

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.pipe(res);
  } catch (err) {
    return res.status(502).send("Failed to stream media");
  }
};
