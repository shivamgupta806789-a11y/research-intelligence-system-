export type FileType = "pdf" | "docx" | "txt";
export type DocumentStatus = "processing" | "ready" | "failed";
export type MessageRole = "user" | "assistant";
export type FindingType =
  | "supporting"
  | "contradicting"
  | "common_theme"
  | "limitation"
  | "knowledge_gap";
export type ConfidenceLevel = "high" | "medium" | "low" | "insufficient";
export type EvidenceRelationship = "supporting" | "contradicting" | "contextual";

export interface HealthResponse {
  status: "ok" | "degraded";
  database: string;
  pgvector: boolean;
  latency_ms: number | null;
}

export interface ModelProbeResult {
  model: string;
  available: boolean;
  latency_ms: number;
  retry_count: number;
  error_category: string | null;
  detail: string;
}

export interface GenerationHealthResponse {
  effective_status: "ok" | "degraded" | "unavailable";
  primary_model: string;
  fallback_model: string | null;
  embedding_model: string;
  embedding_dimensions: number;
  primary: ModelProbeResult | null;
  fallback: ModelProbeResult | null;
  detail: string | null;
}

export interface DocumentItem {
  id: string;
  filename: string;
  file_type: FileType;
  file_size_bytes: number;
  page_count: number | null;
  chunk_count: number;
  status: DocumentStatus;
  error_message: string | null;
  retryable: boolean;
  project_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface DocumentListResponse {
  documents: DocumentItem[];
}

export interface DocumentDeleteResponse {
  deleted: boolean;
  id: string;
  removed_chunks: number;
}

export interface DocumentChunkContextItem {
  id: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  content: string;
  token_estimate: number;
}

export interface DocumentChunkContextResponse {
  document_id: string;
  filename: string;
  file_type: FileType;
  page_count: number | null;
  total_chunks: number;
  chunks: DocumentChunkContextItem[];
}

export interface Citation {
  source_index: number;
  document_id: string;
  document_name: string;
  chunk_id: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  similarity: number;
  rrf_score?: number;
  vector_score?: number;
  fts_score?: number;
  excerpt: string;
  cited_in_answer?: boolean;
  cited_in_findings?: boolean;
  verification_status?:
    | "verified_cited"
    | "verified_finding_support"
    | "verified_retrieved";
}

export interface ConversationItem {
  id: string;
  project_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationListResponse {
  conversations: ConversationItem[];
}

export interface MessageItem {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  citations: Citation[];
  created_at: string;
}

export interface ConversationDetailResponse {
  conversation: ConversationItem;
  messages: MessageItem[];
}

export interface ConversationDeleteResponse {
  deleted: boolean;
  id: string;
}

export interface SendMessageRequest {
  content: string;
  document_ids?: string[] | null;
}

export interface SendMessageResponse {
  conversation: ConversationItem;
  user_message: MessageItem;
  assistant_message: MessageItem;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  document_count: number;
  run_count: number;
  saved_finding_count: number;
  note_count: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectListResponse {
  projects: ProjectItem[];
}

export interface ProjectDetailResponse {
  project: ProjectItem;
  documents: DocumentItem[];
  conversations: ConversationItem[];
}

export interface ProjectDocumentListResponse {
  project_id: string;
  documents: DocumentItem[];
}

export interface FindingEvidenceItem {
  id: string;
  finding_id: string;
  chunk_id: string;
  document_id: string;
  document_name: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  excerpt: string;
  relationship: EvidenceRelationship;
  relevance_score: number;
}

export interface ResearchFindingItem {
  id: string;
  run_id: string;
  project_id: string;
  claim: string;
  description: string;
  finding_type: FindingType;
  confidence: ConfidenceLevel;
  explanation: string;
  is_saved: boolean;
  created_at: string;
  evidence: FindingEvidenceItem[];
}

export interface FindingListResponse {
  findings: ResearchFindingItem[];
}

export interface CrossDocumentSynthesis {
  repeated_themes: string[];
  terminology_differences: string[];
  contradictions: string[];
  unique_document_insights: string[];
  direct_facts: string[];
  interpretations: string[];
  unresolved_questions: string[];
}

export interface ResearchBrief {
  title: string;
  research_question: string;
  generated_at: string;
  executive_summary: string;
  background_and_context: string;
  key_findings: Array<{
    claim: string;
    finding_type: string;
    confidence: string;
    description: string;
    explanation: string;
    citations?: string;
  }>;
  cross_document_comparison: string;
  supporting_evidence: Array<{
    ref_number: number;
    claim: string;
    location: string;
    excerpt: string;
    relevance_score: number;
  }>;
  contradicting_evidence: Array<{
    ref_number: number;
    claim: string;
    location: string;
    excerpt: string;
    relevance_score: number;
  }>;
  limitations: string[];
  knowledge_gaps: string[];
  conclusion: string;
  references: Array<{
    ref_number: number;
    document_name: string;
    page_number: number | null;
    section_title: string | null;
    chunk_index: number;
    similarity: number;
  }>;
}

export interface ResearchRunItem {
  id: string;
  project_id: string;
  conversation_id: string | null;
  query: string;
  status: "pending" | "running" | "completed" | "failed";
  result: {
    executive_answer?: string;
    citations?: Citation[];
    cross_document_synthesis?: CrossDocumentSynthesis;
    related_questions?: string[];
    citation_validation?: Record<string, number>;
    report?: ResearchBrief;
    error?: string;
  };
  model_name: string;
  retrieval_metadata: {
    subquery_count?: number;
    vector_hits?: number;
    fts_hits?: number;
    unique_candidates?: number;
    returned_chunks?: number;
    document_ids_hit?: string[];
    latency_ms?: number;
    plan?: {
      original_query: string;
      intent: string;
      concepts: string[];
      subquestions: Array<{ question: string; keywords: string[] }>;
      used_llm_decomposition: boolean;
    };
  };
  created_at: string;
  updated_at: string;
  findings: ResearchFindingItem[];
}

export interface ResearchRunListResponse {
  runs: ResearchRunItem[];
}

export interface ResearchReportResponse {
  run_id: string;
  project_id: string;
  report: ResearchBrief;
}

export interface NoteItem {
  id: string;
  project_id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface NoteListResponse {
  notes: NoteItem[];
}

export interface InspectedEvidence {
  source_index?: number;
  document_id: string;
  document_name: string;
  chunk_id: string;
  chunk_index: number;
  page_number: number | null;
  section_title: string | null;
  excerpt: string;
  relevance_score: number;
  relationship?: EvidenceRelationship;
  finding_claim?: string;
  cited_in_answer?: boolean;
  verification_status?: string;
}
