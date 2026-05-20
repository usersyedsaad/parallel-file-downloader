# Parallel File Downloader

Full-stack app for downloading large files using HTTP byte-range chunks.

- **Backend:** FastAPI + httpx (proxied through `/api/*`)
- **Frontend:** Next.js + Tailwind CSS
- **Deploy:** Vercel (Python serverless + Next.js)

## Features

- HEAD inspect with `Accept-Ranges: bytes` validation
- Configurable chunk count
- Sequential or parallel download modes
- Backend asyncio batch downloads (parallel httpx)
- Per-chunk and total progress, speed, and ETA
- Resume failed chunks (skips `done` chunks)
- Browser-side merge and file save

## Local development

```bash
# Backend
pip install -r requirements.txt
uvicorn backend.api.index:app --reload --port 8000

# Frontend
cd frontend && npm install && npm run dev
```

## Deploy (one command)

From PowerShell (requires `gh` and `vercel` CLI, already authenticated on this machine):

```powershell
cd C:\Users\HP\.cursor\projects\empty-window
.\deploy-pipeline.ps1
```

Or double-click `run-deploy.cmd`.

This will: build the frontend, commit, push to `parallel-file-downloader` on GitHub, and run `vercel --prod --yes`.

## Manual deploy

```bash
cd frontend && npm install && npm run build
cd .. && vercel --prod --yes
```
