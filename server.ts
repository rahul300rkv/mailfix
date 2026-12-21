import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const app = express();
const PORT = 3000;
const ROOT_DIR = process.cwd();

app.use(cors());
// HTML tools like job-application.html, resignation.html, sarkari-letter.html, and whatsapp-dhanda.html
// send JSON strings via fetch() without an explicit Content-Type header (browser defaults to text/plain).
app.use(express.json({ limit: '2mb', type: ['application/json', 'text/plain'] }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Initialize Google GenAI if key is available
const geminiApiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

// NVIDIA NIM Helper (matches api/_nim.js)
const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_MODELS = [
  'meta/llama-3.3-70b-instruct',
  'google/gemma-4-31b-it',
  'mistralai/mistral-large-2-instruct',
  'meta/llama-3.1-8b-instruct',
];

function cleanText(t: string): string {
  return String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function parseRequestBody(req: Request): any {
  const b = req.body;
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b);
    } catch {
      return null;
    }
  }
  return null;
}

async function callNim(messages: any[], max_tokens = 500, temperature = 0.6) {
  const key = process.env.NVIDIA_API_KEY;
  if (!key) return null;

  const models = (process.env.NVIDIA_MODEL || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  const modelChain = models.length ? models : DEFAULT_MODELS;

  for (const model of modelChain) {
    try {
      const response = await fetch(NIM_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: 'Bearer ' + key,
        },
        body: JSON.stringify({ model, messages, max_tokens, temperature, stream: false }),
      });
      let data: any;
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      if (response.ok) {
        const msg = data?.choices?.[0]?.message;
        if (msg && typeof msg.content === 'string') msg.content = cleanText(msg.content);
        if (msg && msg.content) return { status: 200, data };
      } else if (response.status === 401 || response.status === 400) {
        return { status: response.status, data };
      }
    } catch (err) {
      console.error('NIM fetch error:', model, err);
    }
  }
  return null;
}

async function callGemini(messages: Array<{ role: string; content: string }>) {
  if (!ai) return null;
  try {
    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content);
    const nonSystem = messages.filter((m) => m.role !== 'system');
    const contents =
      nonSystem.length === 1 && nonSystem[0].role === 'user'
        ? nonSystem[0].content
        : nonSystem.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        ...(systemParts.length ? { systemInstruction: systemParts.join('\n\n') } : {}),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    return response.text ? cleanText(response.text) : null;
  } catch (err) {
    console.error('Gemini fetch error:', err);
    return null;
  }
}

// POST /api/chat — matches api/chat.js
app.post('/api/chat', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = parseRequestBody(req);
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return res.status(400).json({ error: { message: 'Invalid request.' } });
    }

    const messages = body.messages.slice(0, 6).map((m: any) => ({
      role: ['system', 'user', 'assistant'].includes(m && m.role) ? m.role : 'user',
      content: String((m && m.content) || '').slice(0, 6000),
    }));
    const max_tokens = Math.min(Math.max(parseInt(body.max_tokens) || 500, 1), 1000);
    const temperature = Math.min(Math.max(Number(body.temperature) || 0.6, 0), 1.2);

    if (process.env.NVIDIA_API_KEY) {
      const nimResult = await callNim(messages, max_tokens, temperature);
      if (nimResult && nimResult.status === 200) {
        return res.status(200).json(nimResult.data);
      }
    }

    if (ai) {
      const geminiText = await callGemini(messages);
      if (geminiText) {
        return res.status(200).json({
          choices: [
            {
              message: {
                role: 'assistant',
                content: geminiText,
              },
            },
          ],
        });
      }
    }

    return res.status(500).json({ error: { message: 'AI service is not configured or unavailable.' } });
  } catch (err) {
    console.error('API Chat Error:', err);
    return res.status(500).json({ error: { message: 'Something went wrong. Please try again.' } });
  }
});

// Rate limit and instructions matching api/paraphrase.js
const paraphraseRequests = new Map<string, { start: number; count: number }>();
const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 20;

const MODE_INSTRUCTIONS: Record<string, string> = {
  standard: 'Naturally rewrite the text while preserving its exact meaning and important details.',
  fluency: 'Improve grammar, readability, sentence flow, vocabulary and naturalness while preserving the original meaning.',
  formal: 'Rewrite the text in a professional, formal, polished and appropriate style while preserving the original meaning.',
  simple: 'Rewrite the text using simple, clear, easy-to-understand language while preserving the original meaning.',
  creative: 'Rewrite the text in an engaging, natural, varied and expressive style while preserving the original meaning.',
};

function checkRateLimit(ip: string) {
  const now = Date.now();
  const existing = paraphraseRequests.get(ip);
  if (!existing || now - existing.start > WINDOW_MS) {
    paraphraseRequests.set(ip, { start: now, count: 1 });
    return { allowed: true, remaining: MAX_REQUESTS - 1, retryAfter: 0 };
  }
  if (existing.count >= MAX_REQUESTS) {
    return {
      allowed: false,
      remaining: 0,
      retryAfter: Math.ceil((WINDOW_MS - (now - existing.start)) / 1000),
    };
  }
  existing.count++;
  return { allowed: true, remaining: MAX_REQUESTS - existing.count, retryAfter: 0 };
}

// POST /api/paraphrase — matches api/paraphrase.js
app.post('/api/paraphrase', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const rateLimit = checkRateLimit(ip);
    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfter));
      return res.status(429).json({ error: 'Too many requests. Please try again in an hour.' });
    }

    const body = parseRequestBody(req);
    if (!body) return res.status(400).json({ error: 'Invalid request.' });

    const { text, mode = 'standard', language = 'English' } = body;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Please enter some text.' });
    }
    if (text.trim().length > 2000) {
      return res.status(400).json({ error: 'Maximum 2,000 characters allowed per request.' });
    }

    const instruction = MODE_INSTRUCTIONS[mode] || MODE_INSTRUCTIONS.standard;
    const lang = String(language).slice(0, 40);

    const prompt = `You are an expert multilingual paraphrasing assistant.

Your task is to paraphrase the user's text.

STYLE:
${instruction}

OUTPUT LANGUAGE:
${lang}

IMPORTANT RULES:
- Preserve the original meaning.
- Do not invent facts or add unsupported information.
- Do not remove important information.
- Do not summarize unless the original text itself is a summary.
- Do not explain your changes or mention you are an AI.
- Do not put the answer inside quotation marks.
- Return ONLY the paraphrased text.
- Keep approximately the same level of detail.
- Make the result natural and readable.

TEXT TO PARAPHRASE:

${text.trim()}`;

    const messages = [
      { role: 'system', content: 'You are a professional multilingual paraphrasing assistant.' },
      { role: 'user', content: prompt },
    ];

    if (process.env.NVIDIA_API_KEY) {
      const nimRes = await callNim(messages, 2500, 0.7);
      const content = nimRes?.data?.choices?.[0]?.message?.content?.trim();
      if (content) {
        return res.status(200).json({ paraphrased: content, remainingRequests: rateLimit.remaining });
      }
    }

    if (ai) {
      const geminiRes = await callGemini(messages);
      if (geminiRes) {
        return res.status(200).json({ paraphrased: geminiRes, remainingRequests: rateLimit.remaining });
      }
    }

    return res.status(502).json({ error: 'AI service error. Please try again.' });
  } catch (err) {
    console.error('API Paraphrase Error:', err);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

// Block direct static access to server/config/internal files
const BLOCKED_EXACT = new Set([
  '/server.ts',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
  '/vercel.json',
  '/README.md',
]);

app.use((req: Request, res: Response, next: NextFunction) => {
  const p = req.path;
  if (
    p.startsWith('/api/') ||
    p.startsWith('/node_modules/') ||
    p.startsWith('/.') ||
    BLOCKED_EXACT.has(p)
  ) {
    return res.status(404).sendFile(path.join(ROOT_DIR, '404.html'));
  }

  // Normalize trailing slash (vercel.json trailingSlash: false)
  if (p.length > 1 && p.endsWith('/')) {
    const cleanPath = p.slice(0, -1);
    const htmlCandidate = path.join(ROOT_DIR, `${cleanPath}.html`);
    if (fs.existsSync(htmlCandidate)) {
      return res.redirect(301, cleanPath);
    }
  }

  next();
});

// Serve static HTML/assets with clean URL support (e.g., /ctc-calculator -> ctc-calculator.html)
app.use(
  express.static(ROOT_DIR, {
    extensions: ['html', 'htm'],
    dotfiles: 'ignore',
    index: 'index.html',
  })
);

// Express 5 compatible 404 handler (no '*' wildcard crash)
app.use((_req: Request, res: Response) => {
  res.status(404).sendFile(path.join(ROOT_DIR, '404.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`MailFix HTML server running on http://0.0.0.0:${PORT}`);
});
