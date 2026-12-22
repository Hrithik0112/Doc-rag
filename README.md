# PaperTrail

Ask questions about PDFs with streamed answers and verifiable page citations.
Includes hybrid search, resumable indexing, saved chat history, and a usage dashboard.
Ask specific questions or request a brief overview of the available document passages.
The interface includes light/dark themes and dot-matrix loaders with live processing labels.

## Run

Requires running Docker with Docker Compose and a [Gemini API key](https://aistudio.google.com/apikey).

Once: copy `.env.example` to `.env` and set `GEMINI_API_KEY`.

Start from the project root:

```bash
docker compose up --build --wait
```

Open **http://localhost:5173**. The first start downloads dependencies and builds
the frontend and backend images.

Stop everything:

```bash
docker compose down
```

Documents, embeddings, and chat history stay in the database volume between runs.
Questions, answers, and citation passages reload after refresh; use **Load older
messages** for earlier history. Removing a PDF keeps its past chat history.
View logs with `docker compose logs -f`.

## Architecture

```mermaid
flowchart LR
    Gemini[Gemini API]
    subgraph Local[Docker Compose]
        UI[Vite + React] <-->|Uploads, questions, streamed answers and stages| API[FastAPI]
        API --> Ingest[In-process PDF indexing]
        Ingest <-->|Chunks, atomic claims, progress| DB[(PostgreSQL + pgvector)]
        API --> Search[Hybrid retrieval]
        Search <--> DB
        Search --> Answer[Generation and citation checks]
        Answer --> API
        API <-->|Documents, chat history, dashboard| DB
        Answer -->|Save answer and citation snapshots before completion| DB
    end
    Ingest <-->|Embeddings| Gemini
    Search <-->|Question embedding| Gemini
    Answer <-->|Answer generation| Gemini
```

Startup applies the schema before registering vector codecs. Interrupted indexing
can be resumed without redoing completed embeddings; concurrent jobs are rejected.

## Local checks

Tests run locally; GitHub Actions checks are disabled. With Python 3.11+ and Node.js 22.18+:

```bash
python3 -m venv .venv
./.venv/bin/pip install -r requirements-dev.txt
./.venv/bin/python -m unittest discover -s backend/tests -v
(cd frontend && npm ci && npm test && npm run lint && npm run build)
```

Database integration tests require `TEST_DATABASE_URL` pointing to a disposable
pgvector database. See the [evaluation corpus](backend/eval/corpus/README.md) to
run `./.venv/bin/python -m backend.eval.run_eval`; evaluation consumes Gemini quota.

For local, single-user use. No authentication or OCR. Saved history is shared
within this instance; previous turns are not sent as context for new questions.
Citation checks verify source pages, not factual accuracy.
