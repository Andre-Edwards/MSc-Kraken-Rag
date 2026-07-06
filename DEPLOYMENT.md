# Deployment Checklist

This project is easiest to demo with:

- Render Web Service for the FastAPI backend
- Render Static Site or Vercel for the React frontend
- Render persistent disk mounted at `/var/data`

Render persistent disks are available only at runtime, not during build or pre-deploy commands. For that reason, production indexing is handled by `backend/app/scripts/start_production.py`: it checks whether Chroma already has indexes on `/var/data/chroma`, indexes once if needed, and then starts Uvicorn.

## Backend on Render

Create a new **Web Service** from the GitHub repo.

Recommended: make `kraken-rag-assistant` the root of your GitHub repo.

Important: choose **Runtime: Python 3** manually. If a failed deploy log shows a path like
`/opt/render/project/go/src/github.com/...`, the service was created with the wrong runtime.
Create a new Web Service as Python instead of continuing with that service.

Use these settings:

```text
Runtime: Python 3
Root Directory: leave blank
Build Command: cd backend && python3 -m pip install -r requirements.txt
Start Command: cd backend && python3 -m app.scripts.start_production
```

Add a persistent disk:

```text
Mount path: /var/data
Size: 1 GB
```

Add environment variables:

```text
OPENAI_API_KEY=your_key
OPENAI_EMBEDDING_MODEL=text-embedding-3-small
OPENAI_GENERATION_MODEL=gpt-4o-mini
APP_SECRET_KEY=replace-with-a-long-random-secret
DEMO_EMAIL=demo@example.com
DEMO_PASSWORD=demo1234
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=replace-with-a-private-admin-password
SEED_TESTING_USERS=true
TESTING_ACCOUNT_COUNT=10
TESTING_ACCOUNT_EMAIL_PREFIX=tester
TESTING_ACCOUNT_DOMAIN=example.com
TESTING_ACCOUNT_PASSWORD_PREFIX=kraken-test-
ADMIN_EXPORT_TOKEN=replace-with-a-private-export-token
KRAKEN_PDF_DIR=/opt/render/project/src/data/kraken_PDFs
CHROMA_DIR=/var/data/chroma
SQLITE_PATH=/var/data/app.db
AUTO_INGEST_ON_START=true
FORCE_REINDEX_ON_START=false
CORS_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,https://YOUR-FRONTEND-URL
PYTHON_VERSION=3.12.8
```

On the first deploy, Render will index the PDFs before the backend starts. Later deploys reuse `/var/data/chroma`.

The backend seeds one admin user, one demo user, and 10 testing users on startup:

```text
admin@example.com / your ADMIN_PASSWORD value
demo@example.com / demo1234
tester01@example.com / kraken-test-01
tester02@example.com / kraken-test-02
...
tester10@example.com / kraken-test-10
```

To export all user testing logs after signing in, call:

```text
GET /api/chat/export
Header: X-Admin-Token: your ADMIN_EXPORT_TOKEN value
```

## Frontend on Render Static Site

Create a new **Static Site** from the same GitHub repo.

Use these settings:

```text
Root Directory: frontend
Build Command: npm install --strict-ssl=false && npm run build
Publish Directory: dist
```

Add environment variable:

```text
VITE_API_BASE_URL=https://YOUR-BACKEND.onrender.com
```

After the frontend URL is created, go back to the backend service and update:

```text
CORS_ORIGINS=https://YOUR-FRONTEND.onrender.com,http://127.0.0.1:5173,http://localhost:5173
```

Redeploy the backend after changing CORS.
