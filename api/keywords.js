// GET / POST /api/keywords — Server-side multi-engine keyword autocomplete & suggestion miner
// Fetches Google Search (client=chrome with suggestrelevance), YouTube (ds=yt), Google Shopping (ds=sh), and DuckDuckGo,
// plus calibrated Est. Monthly Volume Bands & Keyword Difficulty (KD 0-100) estimates.
const { parseBody } = require("./_nim");

const VALID_GL = new Set(["in", "us", "gb", "ae", "ca", "au", "sg"]);
const VALID_HL = new Set(["en", "hi", "mr", "ta", "te", "bn", "gu"]);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function extractInput(rawQ, rawGl, rawHl, rawSource) {
  let q = String(rawQ || "").trim();
  let gl = String(rawGl || "in").toLowerCase().trim();
  let hl = String(rawHl || "en").toLowerCase().trim();
  let source = String(rawSource || "all").toLowerCase().trim();

  if (/^https?:\/\/suggestqueries\.google\.com\//i.test(q)) {
    try {
      const u = new URL(q);
      const uq = u.searchParams.get("q");
      const ugl = u.searchParams.get("gl");
      const uhl = u.searchParams.get("hl");
      const uds = u.searchParams.get("ds");
      if (uq) q = uq.trim();
      if (ugl && VALID_GL.has(ugl.toLowerCase())) gl = ugl.toLowerCase();
      if (uhl && VALID_HL.has(uhl.toLowerCase())) hl = uhl.toLowerCase();
      if (uds === "yt") source = "youtube";
      else if (uds === "sh") source = "shopping";
    } catch (_) {}
  }

  q = q.replace(/\s+/g, " ").slice(0, 120);
  if (!VALID_GL.has(gl)) gl = "in";
  if (!VALID_HL.has(hl)) hl = "en";
  if (!["all", "google", "youtube", "shopping", "duckduckgo"].includes(source)) source = "all";

  return { q, gl, hl, source };
}

function classifyIntent(kw) {
  const s = kw.toLowerCase();
  if (/[\u0900-\u097F]/.test(kw) || /\b(kya|kaise|kyu|kyun|hota|hoti|hai|mein|hindi|hinglish|nikale|bhejo|likho|matlab)\b/.test(s)) {
    if (/\b(kya|kaise|kyu|kyun)\b/.test(s)) return "Question / Hinglish";
    return "Hindi / Hinglish";
  }
  if (/^(what|how|why|when|where|which|who|can|does|is|are|should)\b|\?$/.test(s)) return "Question";
  if (/\b(vs|versus|compare|difference|or)\b/.test(s)) return "Comparison";
  if (/\b(calculator|calc|generator|maker|converter|tool|template|format|checker|check|chart|pdf|download|app)\b/.test(s)) return "Tool / Asset";
  if (/\b(price|cost|best|top|buy|review|under|cheap|near me|fees|charges)\b/.test(s)) return "Commercial";
  return "Informational";
}

function estimateMetrics({ relevance, rank, sources, words, intent }) {
  const rel = Number(relevance) || 500;
  const rnk = Number(rank) || 5;
  const srcList = Array.isArray(sources) ? sources : [];
  const w = Number(words) || 2;

  // 1. Estimated Monthly Search Volume Band (calibrated from autocomplete relevance + rank + overlap + specificity)
  let demandIndex = rel;
  if (srcList.length >= 2) demandIndex += 45;
  if (srcList.length >= 3) demandIndex += 35;
  if (rnk === 1) demandIndex += 35;
  else if (rnk === 2) demandIndex += 20;
  else if (rnk === 3) demandIndex += 10;
  if (w >= 5) demandIndex -= 35;
  else if (w <= 2 && rel >= 700) demandIndex += 40;

  let volumeBand = "< 200/mo";
  let volumeMid = 90;
  if (demandIndex >= 1220) {
    volumeBand = "10K–100K/mo";
    volumeMid = 35000;
  } else if (demandIndex >= 900) {
    volumeBand = "5K–20K/mo";
    volumeMid = 10000;
  } else if (demandIndex >= 660) {
    volumeBand = "1K–10K/mo";
    volumeMid = 3500;
  } else if (demandIndex >= 595) {
    volumeBand = "500–2K/mo";
    volumeMid = 1100;
  } else if (demandIndex >= 535) {
    volumeBand = "100–1K/mo";
    volumeMid = 400;
  }

  // 2. Estimated Keyword Difficulty (KD 0-100) from head-term length, relevance concentration, intent & commerciality
  let kd = w <= 2 ? 42 : w === 3 ? 28 : w === 4 ? 17 : w === 5 ? 10 : 6;
  kd += Math.max(0, Math.round((rel - 460) / 28));

  if (intent === "Commercial") kd += 18;
  else if (intent === "Tool / Asset") kd += 12;
  else if (intent === "Informational") kd += 6;
  else if (intent === "Comparison") kd += 4;
  else if (intent === "Question") kd -= 4;
  else if (intent === "Hindi / Hinglish" || intent === "Question / Hinglish") kd -= 9;

  if (srcList.includes("Shopping")) kd += 10;
  if (srcList.length >= 2 && rel >= 700) kd += 4;

  kd = Math.max(8, Math.min(95, Math.round(kd)));
  const kdTier = kd <= 29 ? "easy" : kd <= 59 ? "medium" : "hard";
  const kdLabel = kd <= 29 ? "Easy" : kd <= 59 ? "Medium" : "Hard";

  return { volumeBand, volumeMid, kd, kdLabel, kdTier };
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, "Accept": "application/json, text/plain, */*" }
    });
    if (!r.ok) return null;
    const txt = await r.text();
    try { return JSON.parse(txt); } catch { return null; }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogle(query, gl, hl, ds = "") {
  const dsParam = ds ? `&ds=${encodeURIComponent(ds)}` : "";
  const client = ds === "yt" ? "firefox" : "chrome";
  const url = `https://suggestqueries.google.com/complete/search?client=${client}${dsParam}&gl=${gl}&hl=${hl}&q=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  if (!Array.isArray(data) || !Array.isArray(data[1])) return { items: [], endpoint: url };
  const meta = data[4] && typeof data[4] === "object" ? data[4] : {};
  const rels = Array.isArray(meta["google:suggestrelevance"]) ? meta["google:suggestrelevance"] : [];
  const srcName = ds === "yt" ? "YouTube" : ds === "sh" ? "Shopping" : "Google";
  const items = data[1].map((kw, i) => ({
    keyword: String(kw || "").trim(),
    source: srcName,
    seedQuery: query,
    rank: i + 1,
    relevance: typeof rels[i] === "number" ? rels[i] : Math.max(400, 650 - i * 18)
  })).filter(x => x.keyword);
  return { items, endpoint: url, verbatimRelevance: meta["google:verbatimrelevance"] || null };
}

async function fetchDuckDuckGo(query) {
  const url = `https://duckduckgo.com/ac/?q=${encodeURIComponent(query)}&type=list`;
  const data = await fetchJson(url);
  if (!Array.isArray(data) || !Array.isArray(data[1])) return { items: [], endpoint: url };
  return {
    items: data[1].map((kw, i) => ({
      keyword: String(kw || "").trim(),
      source: "DuckDuckGo",
      seedQuery: query,
      rank: i + 1,
      relevance: Math.max(380, 580 - i * 15)
    })).filter(x => x.keyword),
    endpoint: url
  };
}

function getBatchQueries(q, batch) {
  switch (batch) {
    case "questions":
      return [
        `what is ${q}`, `how to ${q}`, `why ${q}`, `which ${q}`,
        `${q} kya hai`, `${q} kaise`, `${q} meaning`, `${q} vs`
      ];
    case "modifiers":
      return [
        `${q} calculator`, `${q} chart`, `${q} format`, `${q} pdf`,
        `${q} in hindi`, `${q} in english`, `best ${q}`, `${q} online free`
      ];
    case "az1":
      return "abcdefghi".split("").map(ch => `${q} ${ch}`);
    case "az2":
      return "jklmnopqr".split("").map(ch => `${q} ${ch}`);
    case "az3":
      return "stuvwxyz".split("").map(ch => `${q} ${ch}`);
    default:
      return [q];
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: { message: "Method Not Allowed" } });
  }

  const raw = req.method === "POST" ? (parseBody(req) || {}) : (req.query || {});
  const { q, gl, hl, source } = extractInput(raw.q, raw.gl, raw.hl, raw.source);
  const batch = String(raw.batch || "seed").toLowerCase().trim();

  if (!q) {
    return res.status(400).json({ error: { message: "Please enter a seed keyword or suggestqueries URL." } });
  }

  const queries = getBatchQueries(q, batch);
  const tasks = [];
  const endpoints = [];

  if (batch === "seed") {
    if (source === "all" || source === "google") tasks.push(fetchGoogle(q, gl, hl, ""));
    if (source === "all" || source === "youtube") tasks.push(fetchGoogle(q, gl, hl, "yt"));
    if (source === "shopping") tasks.push(fetchGoogle(q, gl, hl, "sh"));
    if (source === "all" || source === "duckduckgo") tasks.push(fetchDuckDuckGo(q));
  } else {
    const ds = source === "youtube" ? "yt" : source === "shopping" ? "sh" : "";
    for (const subQ of queries) {
      if (source === "duckduckgo") tasks.push(fetchDuckDuckGo(subQ));
      else tasks.push(fetchGoogle(subQ, gl, hl, ds));
    }
  }

  const settled = await Promise.allSettled(tasks);
  const map = new Map();
  let verbatimRelevance = null;

  for (const r of settled) {
    if (r.status !== "fulfilled" || !r.value) continue;
    if (r.value.endpoint && endpoints.length < 4) endpoints.push(r.value.endpoint);
    if (r.value.verbatimRelevance && !verbatimRelevance) verbatimRelevance = r.value.verbatimRelevance;

    for (const item of r.value.items) {
      const key = item.keyword.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          keyword: item.keyword,
          sources: [item.source],
          seedQuery: item.seedQuery,
          relevance: item.relevance,
          rank: item.rank,
          words: item.keyword.split(/\s+/).filter(Boolean).length,
          intent: classifyIntent(item.keyword)
        });
      } else {
        const existing = map.get(key);
        if (!existing.sources.includes(item.source)) existing.sources.push(item.source);
        if (item.relevance > existing.relevance) existing.relevance = item.relevance;
        if (item.rank < existing.rank) existing.rank = item.rank;
      }
    }
  }

  if (batch === "seed" && verbatimRelevance && map.has(q.toLowerCase())) {
    const exact = map.get(q.toLowerCase());
    if (verbatimRelevance > exact.relevance) exact.relevance = verbatimRelevance;
  }

  const results = Array.from(map.values())
    .map(item => ({ ...item, ...estimateMetrics(item) }))
    .sort((a, b) => b.relevance - a.relevance || a.rank - b.rank);

  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  return res.status(200).json({
    seed: q,
    gl,
    hl,
    source,
    batch,
    verbatimRelevance,
    endpoints,
    count: results.length,
    results
  });
};
