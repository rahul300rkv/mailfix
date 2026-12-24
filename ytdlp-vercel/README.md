# MailFix Optional `yt-dlp` Serverless Endpoint (Vercel-Only)

MailFix's main `/api/social-media` already extracts **Instagram Reels, Videos, Photos, Carousels, post-based Profile DPs, Facebook Videos & Reels, and X / Twitter Videos/GIFs/Photos directly on Vercel** with zero extra setup.

Only deploy this subfolder if you also want cookie-authenticated **Instagram Stories** on a second free project in your same Vercel account (no Railway/Render/Fly.io needed):

1. In Vercel, click **Add New → Project**, import this repo, and set **Root Directory** to `ytdlp-vercel`.
2. Add env vars on that project:
   - `YTDLP_API_KEY`: any random secret string
   - `YTDLP_COOKIES_B64`: base64-encoded Netscape `cookies.txt` (required by Meta for Stories)
3. On your main `mailfix` Vercel project, set:
   - `YTDLP_API_URL`: `https://<your-ytdlp-vercel-project>.vercel.app/api/extract`
   - `YTDLP_API_KEY`: the same secret string
4. Redeploy `mailfix`. YouTube remains blocked (`403`) for AdSense compliance.
