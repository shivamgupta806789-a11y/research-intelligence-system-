# Document Copilot — Research Intelligence System

Evidence-driven Research Intelligence platform built with FastAPI, Supabase PostgreSQL (`pgvector` + PostgreSQL FTS), the Google Gemini API, and React + TypeScript + Tailwind CSS.

---

## Architecture Overview

```text
document-copilot/
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI app, CORS, lifespan, error handling
│   │   ├── config.py                # Pydantic Settings (.env, SecretStr credentials)
│   │   ├── dependencies.py          # Dependency injection providers
│   │   ├── logging_config.py        # Safe structured logging configuration
│   │   ├── db/connection.py         # psycopg3 AsyncConnectionPool + pgvector
│   │   ├── schemas/                 # Typed Pydantic contracts
│   │   ├── services/
│   │   │   ├── extractor.py         # PyMuPDF PDF + DOCX + TXT extraction
│   │   │   ├── chunker.py           # Segment-isolated overlapping chunker
│   │   │   ├── embeddings.py        # Gemini 768-dim embeddings + retry pacing
│   │   │   ├── generation.py        # Centralized Gemini retry + fallback client
│   │   │   ├── staging.py           # Temporary staging for safe failed-doc retry
│   │   │   ├── rag.py               # Grounded multi-turn document Q&A
│   │   │   ├── planner.py           # Deterministic + structured query planner
│   │   │   ├── retrieval.py         # Hybrid pgvector + FTS + RRF retrieval
│   │   │   ├── research_engine.py   # Evidence analysis, synthesis & citation validation
│   │   │   └── report_generator.py  # 12-section Research Brief + Markdown/PDF export
│   │   └── routers/                 # health, documents, conversations, projects, notes, research
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   └── 002_research_intelligence.sql
│   ├── scripts/migrate.py
│   ├── .env.example
│   └── tests/
├── frontend/
│   ├── .env.example
│   └── src/                         # Monochrome (#080808) React + TS + Vite workstation
└── README.md
```

---

## Database Schema

- **`documents` & `document_chunks`:** Core ingestion store with `vector(768)` (`HNSW`) and `content_tsv` (`GIN`) generated column for hybrid retrieval without duplicating text or regenerating embeddings.
- **`research_projects` & `project_documents`:** Independent workspaces with many-to-many document associations (removing from a project preserves the original document).
- **`research_runs`, `research_findings`, `finding_evidence`:** Persisted query plans, RRF retrieval metadata, validated structured findings (`supporting`, `contradicting`, `common_theme`, `limitation`, `knowledge_gap`), saved flags, and traceable chunk evidence links.
- **`research_notes`:** Project-scoped user notes.
- **`conversations` & `messages`:** Multi-turn history optionally linked to a research project.

---

## Environment Configuration

Copy the safe `.env.example` templates before running locally (never commit `.env` files):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Key backend environment variables (`backend/.env`):
- `DATABASE_URL`: Supabase PostgreSQL connection URI
- `GEMINI_API_KEY`: Google Gemini API key
- `GEMINI_CHAT_MODEL`: Primary generation model (`gemini-3.8-flash`)
- `GEMINI_FALLBACK_CHAT_MODEL`: Fallback model for transient availability errors (`gemini-3.5-flash-lite`)
- `GEMINI_EMBEDDING_MODEL`: `gemini-embedding-001` (`EMBEDDING_DIMENSIONS=768`)

---

## Running Locally

```bash
# Backend (Python 3.13 + uv)
cd backend
uv sync
uv run python scripts/migrate.py
uv run pytest -v
uv run uvicorn app.main:app --reload --port 8000

# Frontend
cd frontend
npm install
npm run build
npm run dev -- --port 5173
```

Health & Generation Diagnostics:
- `GET /api/health` checks PostgreSQL + `pgvector` availability.
- `GET /api/health/generation` probes both primary and fallback Gemini generation models.
