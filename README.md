# Live Notepad on Vercel

## Deploy
1. In this folder run: `npx vercel` (log in and accept the defaults; framework: Other).
   Or push the folder to GitHub and import it at vercel.com/new.
2. In the Vercel project, open **Storage**, add a **Redis** database (Upstash has a free tier)
   and connect it to the project. Check that `REDIS_URL` or `KV_URL` appears under
   **Settings > Environment Variables**. It must start with `redis://` or `rediss://`.
3. Add the environment variable `TEACHER_KEY` with your own password.
4. Redeploy: `npx vercel --prod`, or "Redeploy" in the dashboard.

Share the production URL. Tap **Teacher** and enter your password; everyone else watches.

## Notes
- WebSockets need Fluid compute (default for projects created after April 2025).
- Vercel closes each connection when the function reaches its time limit. The page reconnects
  on its own, so you may see "Reconnecting" briefly now and then.

## Run locally
    npm install
    npm run local
Password: teach123
