# MailFix `yt-dlp` Backend Service

Vercel serverless functions run Node.js without Python/`yt-dlp`/`ffmpeg`, and Meta (Instagram/Facebook) blocks anonymous datacenter IPs. This lightweight FastAPI service wraps [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) so MailFix's Instagram, Facebook, and Stories downloaders work reliably.

## Deploy in 2 Minutes (Railway / Render / Fly.io / Docker)

1. Point Railway / Render / Fly.io to this `ytdlp-service` directory (it uses `Dockerfile`).
2. Set optional environment variables:
   - `YTDLP_API_KEY` — random secret token to protect `/extract`.
   - `YTDLP_COOKIES_B64` — base64-encoded Netscape `cookies.txt` (needed for Instagram Stories or login-walled Reels).
3. In **Vercel → Project Settings → Environment Variables**, add:
   - `YTDLP_API_URL` = `https://your-deployed-service-url`
   - `YTDLP_API_KEY` = same secret token as above.
4. Redeploy Vercel — `/api/social-media` automatically switches to `yt-dlp` for all Instagram, Facebook, and Twitter/X tools!

> **Note:** Twitter/X extraction already works natively on Vercel with zero setup via `api.fxtwitter.com` / `api.vxtwitter.com`, and local Video → Audio extraction runs 100% in the browser.
