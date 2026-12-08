-- 002_research_intelligence.sql
-- Incremental migration evolving Document Copilot into a Research Intelligence System.
-- Idempotent and non-destructive: preserves existing tables, documents, and 768-dim embeddings.

-- 1. Full-text search support on existing document_chunks without duplicating text or regenerating embeddings
ALTER TABLE document_chunks
    ADD COLUMN IF NOT EXISTS content_tsv tsvector
    GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;

CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv_gin
    ON document_chunks USING GIN (content_tsv);

-- 2. research_projects: independent research workspaces
CREATE TABLE IF NOT EXISTS research_projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (char_length(name) > 0 AND char_length(name) <= 160),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_research_projects_updated_at ON research_projects;
CREATE TRIGGER trg_research_projects_updated_at
    BEFORE UPDATE ON research_projects
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_research_projects_updated_at
    ON research_projects (updated_at DESC);

-- 3. project_documents: many-to-many association between projects and uploaded documents
CREATE TABLE IF NOT EXISTS project_documents (
    project_id UUID NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_project_documents_document_id
    ON project_documents (document_id);

-- 4. Optional association of conversations with a research project
ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS project_id UUID NULL REFERENCES research_projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_project_id
    ON conversations (project_id, updated_at DESC);

-- 5. research_runs: persisted multi-query research executions, plans, and generated reports
CREATE TABLE IF NOT EXISTS research_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    conversation_id UUID NULL REFERENCES conversations(id) ON DELETE SET NULL,
    query TEXT NOT NULL CHECK (char_length(query) > 0),
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
    result JSONB NOT NULL DEFAULT '{}'::jsonb,
    model_name TEXT NOT NULL DEFAULT '',
    retrieval_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_research_runs_updated_at ON research_runs;
CREATE TRIGGER trg_research_runs_updated_at
    BEFORE UPDATE ON research_runs
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_research_runs_project_created
    ON research_runs (project_id, created_at DESC);

-- 6. research_findings: structured evidence-backed findings extracted during research runs
CREATE TABLE IF NOT EXISTS research_findings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    claim TEXT NOT NULL CHECK (char_length(claim) > 0),
    description TEXT NOT NULL DEFAULT '',
    finding_type TEXT NOT NULL CHECK (
        finding_type IN ('supporting', 'contradicting', 'common_theme', 'limitation', 'knowledge_gap')
    ),
    confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low', 'insufficient')),
    explanation TEXT NOT NULL DEFAULT '',
    is_saved BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_research_findings_run_id
    ON research_findings (run_id);

CREATE INDEX IF NOT EXISTS idx_research_findings_project_saved
    ON research_findings (project_id, is_saved, created_at DESC);

-- 7. finding_evidence: traceable links from findings to retrieved document_chunks
CREATE TABLE IF NOT EXISTS finding_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    finding_id UUID NOT NULL REFERENCES research_findings(id) ON DELETE CASCADE,
    chunk_id UUID NOT NULL REFERENCES document_chunks(id) ON DELETE CASCADE,
    relationship TEXT NOT NULL CHECK (relationship IN ('supporting', 'contradicting', 'contextual')),
    relevance_score DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    CONSTRAINT uq_finding_evidence_finding_chunk_rel UNIQUE (finding_id, chunk_id, relationship)
);

CREATE INDEX IF NOT EXISTS idx_finding_evidence_finding_id
    ON finding_evidence (finding_id);

CREATE INDEX IF NOT EXISTS idx_finding_evidence_chunk_id
    ON finding_evidence (chunk_id);

-- 8. research_notes: user-authored project notes
CREATE TABLE IF NOT EXISTS research_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Untitled Note' CHECK (char_length(title) > 0 AND char_length(title) <= 200),
    content TEXT NOT NULL CHECK (char_length(content) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_research_notes_updated_at ON research_notes;
CREATE TRIGGER trg_research_notes_updated_at
    BEFORE UPDATE ON research_notes
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_research_notes_project_updated
    ON research_notes (project_id, updated_at DESC);
