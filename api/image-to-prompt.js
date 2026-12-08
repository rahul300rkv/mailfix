// POST /api/image-to-prompt — analyzes a resized client image via NVIDIA NIM Vision (best-effort)
const { getClientIP, parseBody } = require("./_nim");

const NIM_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const VISION_MODELS = [
  "meta/llama-3.2-90b-vision-instruct",
  "meta/llama-3.2-11b-vision-instruct",
  "google/gemma-3-27b-it",
  "nvidia/llama-3.1-nemotron-nano-vl-8b-v1"
];

const requests = new Map();
const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 25;

function checkRateLimit(ip) {
  const now = Date.now();
  const existing = requests.get(ip);
  if (!existing || now - existing.start > WINDOW_MS) {
    requests.set(ip, { start: now, count: 1 });
    return { allowed: true, remaining: MAX_REQUESTS - 1 };
  }
  if (existing.count >= MAX_REQUESTS) {
    return { allowed: false, remaining: 0, retryAfter: Math.ceil((WINDOW_MS - (now - existing.start)) / 1000) };
  }
  existing.count++;
  return { allowed: true, remaining: MAX_REQUESTS - existing.count };
}

const STYLE_HINTS = {
  general: "Write a clear, vivid, comma-separated image generation prompt describing the main subject, clothing/details, setting, composition, camera angle, lighting, colors, and artistic style.",
  midjourney: "Write a concise, richly detailed Midjourney-style prompt with strong visual descriptors, lighting, camera lens cues, mood, and composition (no --ar flags needed unless clearly photographic).",
  flux: "Write a natural, descriptive multi-sentence Flux/SDXL prompt detailing the exact visible scene, textures, spatial layout, atmosphere, and lighting.",
  minimal: "Write a short, punchy 1-sentence prompt focusing strictly on core subject, background, and art style."
};

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }
  const key = process.env.NVIDIA_API_KEY;
  if (!key) {
    return res.status(503).json({ error: "AI vision not configured on server; use Browser Analysis mode." });
  }
  const rateLimit = checkRateLimit(getClientIP(req));
  if (!rateLimit.allowed) {
    res.setHeader("Retry-After", String(rateLimit.retryAfter));
    return res.status(429).json({ error: "Hourly AI vision limit reached. Try again later or use Browser Analysis mode." });
  }
  const body = parseBody(req);
  if (!body || typeof body.image !== "string") {
    return res.status(400).json({ error: "Missing image payload." });
  }
  const image = body.image.trim();
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image) || image.length > 1800000) {
    return res.status(400).json({ error: "Invalid or oversized image. Send a resized JPEG/PNG/WebP under 1.3 MB." });
  }
  const styleKey = STYLE_HINTS[body.style] ? body.style : "general";
  const instruction = STYLE_HINTS[styleKey] + " Return ONLY the prompt text without preamble, markdown, or quotation marks.";

  let lastStatus = 502;
  for (const model of VISION_MODELS) {
    try {
      const response = await fetch(NIM_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": "Bearer " + key
        },
        body: JSON.stringify({
          model,
          messages: [{
            role: "user",
            content: [
              { type: "text", text: instruction },
              { type: "image_url", image_url: { url: image } }
            ]
          }],
          max_tokens: 450,
          temperature: 0.4,
          stream: false
        })
      });
      let data;
      try { data = await response.json(); } catch { data = {}; }
      if (response.ok) {
        const raw = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        const prompt = String(raw || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        if (prompt) return res.status(200).json({ prompt, remaining: rateLimit.remaining });
      }
      lastStatus = response.status || 502;
      if (lastStatus === 401) break;
    } catch (err) {
      lastStatus = 502;
    }
  }
  return res.status(lastStatus === 401 ? 500 : 502).json({ error: "AI vision service unavailable right now. Use Browser Analysis mode below." });
};
