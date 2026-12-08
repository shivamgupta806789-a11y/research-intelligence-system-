import type {
  ConversationDeleteResponse,
  ConversationDetailResponse,
  ConversationItem,
  ConversationListResponse,
  DocumentChunkContextResponse,
  DocumentDeleteResponse,
  DocumentItem,
  DocumentListResponse,
  FindingListResponse,
  GenerationHealthResponse,
  HealthResponse,
  NoteItem,
  NoteListResponse,
  ProjectDetailResponse,
  ProjectDocumentListResponse,
  ProjectItem,
  ProjectListResponse,
  ResearchFindingItem,
  ResearchReportResponse,
  ResearchRunItem,
  ResearchRunListResponse,
  SendMessageRequest,
  SendMessageResponse,
} from "@/types/api";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new ApiError("Unable to reach the backend server. Check that the API is running.", 0);
  }

  let body: unknown = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      body = await response.json();
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const detail =
      typeof body === "object" &&
      body !== null &&
      "detail" in body &&
      typeof (body as { detail: unknown }).detail === "string"
        ? (body as { detail: string }).detail
        : `Request failed with status ${response.status}.`;
    throw new ApiError(detail, response.status);
  }

  return body as T;
}

export const api = {
  getHealth: (): Promise<HealthResponse> => requestJson<HealthResponse>("/api/health"),

  getGenerationHealth: async (): Promise<GenerationHealthResponse> => {
    const response = await fetch(`${API_BASE_URL}/api/health/generation`);
    const body = (await response.json()) as GenerationHealthResponse;
    return body;
  },

  // Documents
  listDocuments: (): Promise<DocumentListResponse> =>
    requestJson<DocumentListResponse>("/api/documents"),

  uploadDocument: (file: File): Promise<DocumentItem> => {
    const formData = new FormData();
    formData.append("file", file);
    return requestJson<DocumentItem>("/api/documents", {
      method: "POST",
      body: formData,
    });
  },

  retryDocument: (documentId: string): Promise<DocumentItem> =>
    requestJson<DocumentItem>(`/api/documents/${documentId}/retry`, {
      method: "POST",
    }),

  deleteDocument: (documentId: string): Promise<DocumentDeleteResponse> =>
    requestJson<DocumentDeleteResponse>(`/api/documents/${documentId}`, {
      method: "DELETE",
    }),

  getDocumentChunks: (
    documentId: string,
    aroundChunkIndex?: number,
    window = 1
  ): Promise<DocumentChunkContextResponse> => {
    const params = new URLSearchParams();
    if (aroundChunkIndex !== undefined) {
      params.set("around_chunk_index", String(aroundChunkIndex));
      params.set("window", String(window));
    }
    const qs = params.toString();
    return requestJson<DocumentChunkContextResponse>(
      qs ? `/api/documents/${documentId}/chunks?${qs}` : `/api/documents/${documentId}/chunks`
    );
  },

  // Conversations
  listConversations: (projectId?: string): Promise<ConversationListResponse> =>
    requestJson<ConversationListResponse>(
      projectId ? `/api/conversations?project_id=${encodeURIComponent(projectId)}` : "/api/conversations"
    ),

  createConversation: (title?: string, projectId?: string | null): Promise<ConversationItem> =>
    requestJson<ConversationItem>("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(title ? { title } : {}),
        ...(projectId ? { project_id: projectId } : {}),
      }),
    }),

  getConversation: (conversationId: string): Promise<ConversationDetailResponse> =>
    requestJson<ConversationDetailResponse>(`/api/conversations/${conversationId}`),

  deleteConversation: (conversationId: string): Promise<ConversationDeleteResponse> =>
    requestJson<ConversationDeleteResponse>(`/api/conversations/${conversationId}`, {
      method: "DELETE",
    }),

  sendMessage: (
    conversationId: string,
    payload: SendMessageRequest
  ): Promise<SendMessageResponse> =>
    requestJson<SendMessageResponse>(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Research Projects & Document Collections
  listProjects: (): Promise<ProjectListResponse> =>
    requestJson<ProjectListResponse>("/api/projects"),

  createProject: (name: string, description: string): Promise<ProjectItem> =>
    requestJson<ProjectItem>("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description }),
    }),

  getProject: (projectId: string): Promise<ProjectDetailResponse> =>
    requestJson<ProjectDetailResponse>(`/api/projects/${projectId}`),

  updateProject: (
    projectId: string,
    payload: { name?: string; description?: string }
  ): Promise<ProjectItem> =>
    requestJson<ProjectItem>(`/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteProject: (projectId: string): Promise<{ deleted: boolean; id: string }> =>
    requestJson<{ deleted: boolean; id: string }>(`/api/projects/${projectId}`, {
      method: "DELETE",
    }),

  listProjectDocuments: (projectId: string): Promise<ProjectDocumentListResponse> =>
    requestJson<ProjectDocumentListResponse>(`/api/projects/${projectId}/documents`),

  addDocumentsToProject: (
    projectId: string,
    documentIds: string[]
  ): Promise<ProjectDocumentListResponse> =>
    requestJson<ProjectDocumentListResponse>(`/api/projects/${projectId}/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ document_ids: documentIds }),
    }),

  removeDocumentFromProject: (
    projectId: string,
    documentId: string
  ): Promise<{ removed: boolean; project_id: string; document_id: string }> =>
    requestJson<{ removed: boolean; project_id: string; document_id: string }>(
      `/api/projects/${projectId}/documents/${documentId}`,
      { method: "DELETE" }
    ),

  // Research Execution, Findings & Reports
  executeResearch: (
    projectId: string,
    payload: {
      query: string;
      document_ids?: string[] | null;
      conversation_id?: string | null;
      max_chunks?: number;
    }
  ): Promise<ResearchRunItem> =>
    requestJson<ResearchRunItem>(`/api/projects/${projectId}/research`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  listAllResearch: (): Promise<ResearchRunListResponse> =>
    requestJson<ResearchRunListResponse>("/api/research"),

  listProjectResearch: (projectId: string): Promise<ResearchRunListResponse> =>
    requestJson<ResearchRunListResponse>(`/api/projects/${projectId}/research`),

  getResearchRun: (runId: string): Promise<ResearchRunItem> =>
    requestJson<ResearchRunItem>(`/api/research/${runId}`),

  listFindings: (params?: {
    project_id?: string;
    finding_type?: string;
    saved_only?: boolean;
  }): Promise<FindingListResponse> => {
    const sp = new URLSearchParams();
    if (params?.project_id) sp.set("project_id", params.project_id);
    if (params?.finding_type) sp.set("finding_type", params.finding_type);
    if (params?.saved_only) sp.set("saved_only", "true");
    const qs = sp.toString();
    return requestJson<FindingListResponse>(qs ? `/api/findings?${qs}` : "/api/findings");
  },

  setFindingSaved: (findingId: string, isSaved: boolean): Promise<ResearchFindingItem> =>
    requestJson<ResearchFindingItem>(`/api/findings/${findingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_saved: isSaved }),
    }),

  generateReport: (runId: string, regenerate = true): Promise<ResearchReportResponse> =>
    requestJson<ResearchReportResponse>(
      `/api/research/${runId}/report?regenerate=${regenerate ? "true" : "false"}`,
      { method: "POST" }
    ),

  getReportMarkdownUrl: (runId: string): string =>
    `${API_BASE_URL}/api/research/${runId}/report/markdown`,

  getReportPdfUrl: (runId: string): string =>
    `${API_BASE_URL}/api/research/${runId}/report/pdf`,

  fetchReportMarkdownText: async (runId: string): Promise<string> => {
    const res = await fetch(`${API_BASE_URL}/api/research/${runId}/report/markdown`);
    if (!res.ok) {
      throw new ApiError(`Failed to fetch markdown report (${res.status}).`, res.status);
    }
    return res.text();
  },

  // Research Notes
  listProjectNotes: (projectId: string): Promise<NoteListResponse> =>
    requestJson<NoteListResponse>(`/api/projects/${projectId}/notes`),

  createProjectNote: (
    projectId: string,
    payload: { title: string; content: string }
  ): Promise<NoteItem> =>
    requestJson<NoteItem>(`/api/projects/${projectId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateNote: (
    noteId: string,
    payload: { title?: string; content?: string }
  ): Promise<NoteItem> =>
    requestJson<NoteItem>(`/api/notes/${noteId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteNote: (noteId: string): Promise<{ deleted: boolean; id: string }> =>
    requestJson<{ deleted: boolean; id: string }>(`/api/notes/${noteId}`, {
      method: "DELETE",
    }),
};
