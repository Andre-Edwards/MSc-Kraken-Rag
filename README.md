# Kraken RAG Assistant

A citation-grounded RAG assistant for Kraken policy documents, built as an MSc dissertation demo.

The system compares two chunking strategies:

- `fixed_size`: word-window baseline with overlap
- `structure_aware`: section/heading-aware chunking adapted from the previous IR notebook

## Project Layout

```text
kraken-rag-assistant/
├── backend/
│   ├── app/
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── src/
    └── package.json
```

## Backend Setup

```powershell
cd "C:\Users\User\Documents\Msc Dissertation\kraken-rag-assistant\backend"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env` and set:

```text
OPENAI_API_KEY=your_key_here
```

Then index the Kraken PDFs:

```powershell
python -m app.scripts.ingest --force
```

Optional: crawl public webpages into the local corpus, then rebuild the indexes:

```powershell
python -m app.scripts.scrape_web --seed https://www.kraken.com/legal --max-pages 10 --max-depth 1
python -m app.scripts.ingest --force
```

The crawler respects `robots.txt`, restricts itself to configured Kraken domains by default, and stores extracted pages in `backend/storage/web_pages/web_pages.jsonl`.

Run the API:

```powershell
uvicorn app.main:app --reload --port 8000
```

API docs will be available at:

```text
http://127.0.0.1:8000/docs
```

## Frontend Setup

```powershell
cd "C:\Users\User\Documents\Msc Dissertation\kraken-rag-assistant\frontend"
npm install
npm run dev
```

Open:

```text
http://127.0.0.1:5173
```

## Demo Login

```text
Email: demo@example.com
Password: demo1234
```

## Default Corpus Path

The backend expects the PDFs here by default:

```text
C:\Users\User\Documents\Msc Dissertation\kraken_PDFs
```

You can override this in `backend/.env`:

```text
KRAKEN_PDF_DIR=C:\Users\User\Documents\Msc Dissertation\kraken_PDFs
```
