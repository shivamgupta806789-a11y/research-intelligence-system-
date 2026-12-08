import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  FileText,
  FolderKanban,
  History,
  MessageSquare,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, formatFindingType, formatRelativeTime } from "@/lib/utils";
import type {
  ConversationItem,
  DocumentItem,
  InspectedEvidence,
  ProjectItem,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";
import type { AppRoute } from "@/components/layout/Sidebar";

interface DashboardViewProps {
  isLoading: boolean;
  projects: ProjectItem[];
  documents: DocumentItem[];
  recentRuns: ResearchRunItem[];
  savedFindings: ResearchFindingItem[];
  conversations: ConversationItem[];
  retryingDocId: string | null;
  deletingDocId: string | null;
  onNavigate: (route: AppRoute) => void;
  onSelectProject: (projectId: string) => void;
  onOpenCreateProject: () => void;
  onOpenRun: (run: ResearchRunItem) => void;
  onOpenConversation: (conv: ConversationItem) => void;
  onOpenReport: (runId: string) => void;
  onRetryDocument: (documentId: string) => Promise<void>;
  onDeleteDocument: (documentId: string) => Promise<void>;
  onInspectEvidence: (evidence: InspectedEvidence) => void;
}

function getRunStatusLabel(status: ResearchRunItem["status"]): string {
  switch (status) {
    case "completed":
      return "Completed";
    case "running":
      return "Running";
    case "failed":
      return "Failed";
    default:
      return "Pending";
  }
}

function getDocStatusLabel(status: DocumentItem["status"]): string {
  switch (status) {
    case "ready":
      return "Indexed";
    case "processing":
      return "Processing";
    case "failed":
      return "Failed";
  }
}

type ActivityEntry = {
  id: string;
  kind: "document" | "project" | "run" | "conversation" | "finding";
  title: string;
  subtitle: string;
  timestamp: string;
  action: () => void;
};

export function DashboardView({
  isLoading,
  projects,
  documents,
  recentRuns,
  savedFindings,
  conversations,
  retryingDocId,
  deletingDocId,
  onNavigate,
  onSelectProject,
  onOpenCreateProject,
  onOpenRun,
  onOpenConversation,
  onOpenReport,
  onRetryDocument,
  onDeleteDocument,
  onInspectEvidence,
}: DashboardViewProps) {
  const readyDocsCount = documents.filter((d) => d.status === "ready").length;
  const failedDocsCount = documents.filter((d) => d.status === "failed").length;
  const totalChunks = documents.reduce((acc, d) => acc + d.chunk_count, 0);
  const completedRunsCount = recentRuns.filter((r) => r.status === "completed").length;
  const totalExtractedFindings = recentRuns.reduce((acc, r) => acc + r.findings.length, 0);
  const totalLinkedProjectDocs = projects.reduce((acc, p) => acc + p.document_count, 0);
  const totalSavedEvidenceLinks = savedFindings.reduce((acc, f) => acc + f.evidence.length, 0);

  const projectMap = new Map<string, ProjectItem>();
  projects.forEach((p) => projectMap.set(p.id, p));

  const latestRunByProject = new Map<string, ResearchRunItem>();
  recentRuns.forEach((run) => {
    if (!latestRunByProject.has(run.project_id)) {
      latestRunByProject.set(run.project_id, run);
    }
  });

  const stats = [
    {
      label: "Total Documents",
      value: documents.length,
      description:
        documents.length === 0
          ? "Upload PDF, DOCX, or TXT sources"
          : `${readyDocsCount} indexed · ${failedDocsCount} failed · ${totalChunks} chunks`,
      target: "documents" as AppRoute,
      cta: "Manage library",
    },
    {
      label: "Research Projects",
      value: projects.length,
      description:
        projects.length === 0
          ? "Group files into scoped workspaces"
          : `${totalLinkedProjectDocs} document links across workspaces`,
      target: "projects" as AppRoute,
      cta: "Open projects",
    },
    {
      label: "Completed Runs",
      value: completedRunsCount,
      description:
        recentRuns.length === 0
          ? "Run hybrid pgvector + FTS synthesis"
          : `${recentRuns.length} total runs · ${totalExtractedFindings} findings`,
      target: "history" as AppRoute,
      cta: "View history",
    },
    {
      label: "Saved Findings",
      value: savedFindings.length,
      description:
        savedFindings.length === 0
          ? "Bookmark claims from research runs"
          : `${totalSavedEvidenceLinks} verified source chunk links`,
      target: "findings" as AppRoute,
      cta: "Explore findings",
    },
  ];

  // Unified real-data Recent Activity timeline derived from persisted records
  const activityEntries: ActivityEntry[] = [
    ...documents.map((doc) => ({
      id: `doc-${doc.id}`,
      kind: "document" as const,
      title: `Document ${getDocStatusLabel(doc.status).toLowerCase()}: ${doc.filename}`,
      subtitle: `${doc.file_type.toUpperCase()} · ${doc.chunk_count} chunks · ${formatBytes(doc.file_size_bytes)}`,
      timestamp: doc.updated_at || doc.created_at,
      action: () => onNavigate("documents"),
    })),
    ...projects.map((proj) => ({
      id: `proj-${proj.id}`,
      kind: "project" as const,
      title: `Project workspace: ${proj.name}`,
      subtitle: `${proj.document_count} docs · ${proj.run_count} research runs`,
      timestamp: proj.updated_at || proj.created_at,
      action: () => onSelectProject(proj.id),
    })),
    ...recentRuns.map((run) => ({
      id: `run-${run.id}`,
      kind: "run" as const,
      title: `Research run (${getRunStatusLabel(run.status)}): ${run.query}`,
      subtitle: `${projectMap.get(run.project_id)?.name ?? "Project"} · ${run.findings.length} findings`,
      timestamp: run.updated_at || run.created_at,
      action: () => onOpenRun(run),
    })),
    ...conversations.map((conv) => ({
      id: `conv-${conv.id}`,
      kind: "conversation" as const,
      title: `Conversation: ${conv.title}`,
      subtitle: conv.project_id
        ? `Scoped to ${projectMap.get(conv.project_id)?.name ?? "project"}`
        : "General Corpus Q&A",
      timestamp: conv.updated_at || conv.created_at,
      action: () => onOpenConversation(conv),
    })),
    ...savedFindings.map((f) => ({
      id: `finding-${f.id}`,
      kind: "finding" as const,
      title: `Saved finding: ${f.claim}`,
      subtitle: `${formatFindingType(f.finding_type)} · ${projectMap.get(f.project_id)?.name ?? "Project"}`,
      timestamp: f.created_at,
      action: () => onNavigate("findings"),
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 6);

  const isEmpty = !isLoading && projects.length === 0 && documents.length === 0;

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full min-w-0 space-y-7">
        {/* Welcome Header + Quick Actions */}
        <div className="flex flex-wrap items-start justify-between gap-5 border-b border-[#202020] pb-6">
          <div className="min-w-0 space-y-2">
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Research Command Centre
            </p>
            <h1 className="text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              From scattered documents to evidence-backed intelligence
            </h1>
            <p className="max-w-3xl text-[15px] leading-relaxed text-[#A1A1AA]">
              Organize source collections into projects, execute hybrid semantic and keyword retrieval,
              and trace every finding directly to verified source excerpts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button variant="outline" onClick={() => onNavigate("documents")}>
              <Upload className="h-4 w-4" />
              <span>Upload Source</span>
            </Button>
            <Button variant="outline" onClick={onOpenCreateProject}>
              <Plus className="h-4 w-4" />
              <span>New Project</span>
            </Button>
            <Button onClick={() => onNavigate("research")}>
              <Search className="h-4 w-4" />
              <span>New Research</span>
            </Button>
          </div>
        </div>

        {/* 4 Interactive KPI Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {isLoading && documents.length === 0 && projects.length === 0
            ? Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-4 min-h-[172px]"
                >
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-9 w-16" />
                  <Skeleton className="h-4 w-36" />
                </div>
              ))
            : stats.map((stat) => (
                <button
                  key={stat.label}
                  type="button"
                  onClick={() => onNavigate(stat.target)}
                  className="group flex min-w-0 min-h-[172px] flex-col justify-between overflow-hidden rounded-md border border-[#292929] bg-[#111111] p-5 text-left transition-colors hover:border-[#71717A] hover:bg-[#171717] cursor-pointer"
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <p className="text-[13px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                      {stat.label}
                    </p>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-[#71717A] transition-colors group-hover:text-[#F5F5F5]" />
                  </div>

                  <div className="my-2 space-y-1.5">
                    <p className="font-mono text-[32px] leading-none font-semibold text-[#F5F5F5]">
                      {stat.value}
                    </p>
                    <p className="text-[13px] leading-snug text-[#71717A]">{stat.description}</p>
                  </div>

                  <div className="w-full border-t border-[#202020] pt-2.5 text-[12px] font-medium text-[#A1A1AA] group-hover:text-[#F5F5F5]">
                    {stat.cta} &rarr;
                  </div>
                </button>
              ))}
        </div>

        {isEmpty ? (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-8 space-y-5">
            <div className="space-y-2">
              <h2 className="text-[20px] font-semibold text-[#F5F5F5]">
                Set up your first research workspace
              </h2>
              <p className="max-w-2xl text-[15px] leading-relaxed text-[#A1A1AA]">
                Upload PDF, DOCX, or TXT sources in All Documents, group them into a Research
                Project, and run cross-document synthesis with verifiable page and chunk citations.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button onClick={onOpenCreateProject}>
                <Plus className="h-4 w-4" />
                <span>Create Research Project</span>
              </Button>
              <Button variant="outline" onClick={() => onNavigate("documents")}>
                <Upload className="h-4 w-4" />
                <span>Upload Documents</span>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-6 xl:grid-cols-2">
              {/* Recent Research Projects */}
              <section className="min-w-0 rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <FolderKanban className="h-5 w-5 text-[#A1A1AA]" />
                    <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Recent Projects</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("projects")}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                  >
                    <span>View all</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {projects.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#292929] bg-[#0B0B0B] p-6 space-y-3">
                    <p className="text-[15px] font-medium text-[#F5F5F5]">
                      No research projects created yet
                    </p>
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Projects isolate documents, research runs, saved findings, and notes into
                      focused investigations.
                    </p>
                    <Button variant="outline" onClick={onOpenCreateProject}>
                      <Plus className="h-4 w-4" />
                      <span>Create Project</span>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {projects.slice(0, 4).map((proj) => {
                      const latestRun = latestRunByProject.get(proj.id);
                      const statusText = latestRun
                        ? `Last run: ${getRunStatusLabel(latestRun.status)}`
                        : proj.document_count > 0
                          ? "Ready for research"
                          : "Needs documents";

                      return (
                        <button
                          key={proj.id}
                          type="button"
                          onClick={() => onSelectProject(proj.id)}
                          className="flex min-h-[76px] w-full min-w-0 flex-col gap-2.5 rounded-md border border-[#202020] bg-[#171717] p-4 text-left transition-colors hover:border-[#F5F5F5] hover:bg-[#1D1D1D] cursor-pointer"
                        >
                          <div className="flex w-full min-w-0 items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <p className="truncate text-[16px] font-semibold text-[#F5F5F5]">
                                {proj.name}
                              </p>
                              <p className="line-clamp-2 text-[14px] leading-snug text-[#A1A1AA]">
                                {proj.description || "No scope description added."}
                              </p>
                            </div>
                            <Badge variant={latestRun?.status === "completed" ? "solid" : "default"}>
                              {statusText}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262626] pt-2.5 text-[13px] text-[#71717A]">
                            <span>
                              {proj.document_count} {proj.document_count === 1 ? "doc" : "docs"} ·{" "}
                              {proj.run_count} {proj.run_count === 1 ? "run" : "runs"} ·{" "}
                              {proj.saved_finding_count} saved
                            </span>
                            <span>Updated {formatRelativeTime(proj.updated_at)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Documents */}
              <section className="min-w-0 rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <FileText className="h-5 w-5 text-[#A1A1AA]" />
                    <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Recent Documents</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("documents")}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                  >
                    <span>Library</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {documents.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#292929] bg-[#0B0B0B] p-6 space-y-3">
                    <p className="text-[15px] font-medium text-[#F5F5F5]">
                      No documents uploaded yet
                    </p>
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Upload PDF, DOCX, or TXT files to extract text, generate embeddings, and enable
                      grounded research.
                    </p>
                    <Button variant="outline" onClick={() => onNavigate("documents")}>
                      <Upload className="h-4 w-4" />
                      <span>Upload Document</span>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {documents.slice(0, 4).map((doc) => {
                      const isRetrying = retryingDocId === doc.id;
                      const isDeleting = deletingDocId === doc.id;

                      return (
                        <div
                          key={doc.id}
                          className="min-h-[76px] rounded-md border border-[#202020] bg-[#171717] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <button
                                type="button"
                                onClick={() => onNavigate("documents")}
                                title={doc.filename}
                                className="block max-w-full truncate text-left text-[16px] font-semibold text-[#F5F5F5] hover:underline cursor-pointer"
                              >
                                {doc.filename}
                              </button>
                              <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#A1A1AA]">
                                <Badge variant="default">{doc.file_type.toUpperCase()}</Badge>
                                <Badge variant={doc.status === "ready" ? "solid" : "outline"}>
                                  {getDocStatusLabel(doc.status)}
                                </Badge>
                                <span>{doc.chunk_count} chunks</span>
                                <span>
                                  ·{" "}
                                  {doc.page_count !== null
                                    ? `${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}`
                                    : "Page # unavailable"}
                                </span>
                                <span>· {formatBytes(doc.file_size_bytes)}</span>
                              </div>
                            </div>

                            <span className="shrink-0 text-[12px] text-[#71717A]">
                              {formatRelativeTime(doc.created_at)}
                            </span>
                          </div>

                          {doc.status === "failed" && doc.error_message && (
                            <div className="flex items-start gap-2 rounded border border-[#292929] bg-[#111111] px-3 py-2 text-[13px] text-[#D4D4D8]">
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
                              <span className="line-clamp-2">{doc.error_message}</span>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262626] pt-2.5">
                            <span className="text-[12px] text-[#71717A]">
                              {doc.project_ids.length > 0
                                ? `Assigned to ${doc.project_ids.length} ${doc.project_ids.length === 1 ? "project" : "projects"}`
                                : "Unassigned library document"}
                            </span>

                            <div className="flex flex-wrap items-center gap-2">
                              {doc.status === "failed" && doc.retryable && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={isRetrying}
                                  onClick={() => void onRetryDocument(doc.id)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  <span>{isRetrying ? "Retrying..." : "Retry"}</span>
                                </Button>
                              )}
                              {doc.status === "ready" && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => onNavigate("research")}
                                >
                                  <Search className="h-3.5 w-3.5" />
                                  <span>Query</span>
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isDeleting}
                                onClick={() => void onDeleteDocument(doc.id)}
                                aria-label={`Delete ${doc.filename}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{isDeleting ? "Deleting..." : "Delete"}</span>
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Research Runs */}
              <section className="min-w-0 rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <History className="h-5 w-5 text-[#A1A1AA]" />
                    <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
                      Recent Research Runs
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("history")}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                  >
                    <span>History</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {recentRuns.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#292929] bg-[#0B0B0B] p-6 space-y-3">
                    <p className="text-[15px] font-medium text-[#F5F5F5]">
                      No research sessions executed yet
                    </p>
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Select a project and ask a multi-document question to generate structured
                      findings, synthesis comparisons, and verifiable citations.
                    </p>
                    <Button variant="outline" onClick={() => onNavigate("research")}>
                      <Play className="h-4 w-4" />
                      <span>Start Research</span>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {recentRuns.slice(0, 4).map((run) => {
                      const projectName = projectMap.get(run.project_id)?.name ?? "Project";
                      return (
                        <div
                          key={run.id}
                          className="min-h-[76px] rounded-md border border-[#202020] bg-[#171717] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={run.status === "completed" ? "solid" : "outline"}>
                                {getRunStatusLabel(run.status)}
                              </Badge>
                              <Badge variant="default">{projectName}</Badge>
                            </div>
                            <span className="text-[12px] text-[#71717A]">
                              {formatRelativeTime(run.created_at)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => onOpenRun(run)}
                            className="block w-full text-left text-[16px] font-semibold leading-snug text-[#F5F5F5] hover:underline cursor-pointer"
                          >
                            {run.query}
                          </button>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262626] pt-2.5">
                            <span className="text-[13px] text-[#A1A1AA]">
                              {run.findings.length}{" "}
                              {run.findings.length === 1 ? "finding" : "findings"} ·{" "}
                              {run.result?.citations?.length ?? 0} citations
                            </span>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => onOpenReport(run.id)}
                              >
                                <span>Brief</span>
                              </Button>
                              <Button size="sm" onClick={() => onOpenRun(run)}>
                                <span>Reopen Session</span>
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Saved Findings */}
              <section className="min-w-0 rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Bookmark className="h-5 w-5 text-[#A1A1AA]" />
                    <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Saved Findings</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("findings")}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                  >
                    <span>Explorer</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {savedFindings.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#292929] bg-[#0B0B0B] p-6 space-y-3">
                    <p className="text-[15px] font-medium text-[#F5F5F5]">No saved findings yet</p>
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Bookmark important supporting, contradicting, or knowledge-gap findings during
                      research sessions for quick evidence verification.
                    </p>
                    <Button variant="outline" onClick={() => onNavigate("findings")}>
                      <Bookmark className="h-4 w-4" />
                      <span>Open Findings Explorer</span>
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {savedFindings.slice(0, 4).map((finding) => {
                      const projectName = projectMap.get(finding.project_id)?.name ?? "Project";
                      const primaryEvidence = finding.evidence[0];
                      const uniqueSources = new Set(
                        finding.evidence.map((ev) => ev.document_id)
                      ).size;

                      return (
                        <div
                          key={finding.id}
                          className="min-h-[76px] rounded-md border border-[#202020] bg-[#171717] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="solid">
                                {formatFindingType(finding.finding_type)}
                              </Badge>
                              <Badge variant="default">{projectName}</Badge>
                            </div>
                            <Badge variant="muted">confidence: {finding.confidence}</Badge>
                          </div>

                          <div className="space-y-1">
                            <p className="text-[16px] font-semibold leading-snug text-[#F5F5F5]">
                              {finding.claim}
                            </p>
                            <p className="line-clamp-2 text-[14px] leading-relaxed text-[#A1A1AA]">
                              {finding.description}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#262626] pt-2.5">
                            <span className="text-[13px] text-[#71717A]">
                              {finding.evidence.length}{" "}
                              {finding.evidence.length === 1 ? "chunk" : "chunks"} across{" "}
                              {uniqueSources} {uniqueSources === 1 ? "source" : "sources"}
                            </span>

                            {primaryEvidence ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  onInspectEvidence({
                                    document_id: primaryEvidence.document_id,
                                    document_name: primaryEvidence.document_name,
                                    chunk_id: primaryEvidence.chunk_id,
                                    chunk_index: primaryEvidence.chunk_index,
                                    page_number: primaryEvidence.page_number,
                                    section_title: primaryEvidence.section_title,
                                    excerpt: primaryEvidence.excerpt,
                                    relevance_score: primaryEvidence.relevance_score,
                                    relationship: primaryEvidence.relationship,
                                    finding_claim: finding.claim,
                                  })
                                }
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                                <span>Inspect Evidence</span>
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onNavigate("findings")}
                              >
                                <span>Open Explorer</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Unified Recent Activity Timeline */}
            <section className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Activity className="h-5 w-5 text-[#A1A1AA]" />
                  <h2 className="text-[19px] font-semibold text-[#F5F5F5]">Recent Activity</h2>
                </div>
                <span className="text-[13px] text-[#71717A]">
                  {activityEntries.length} most recent workspace events
                </span>
              </div>

              {activityEntries.length === 0 ? (
                <p className="text-[14px] text-[#71717A]">No activity recorded yet.</p>
              ) : (
                <div className="divide-y divide-[#202020] rounded-md border border-[#202020] bg-[#0B0B0B]">
                  {activityEntries.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.action}
                      className="flex min-h-[64px] w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#171717] cursor-pointer"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#292929] bg-[#171717] text-[#A1A1AA]">
                          {item.kind === "document" ? (
                            <FileText className="h-4 w-4" />
                          ) : item.kind === "project" ? (
                            <FolderKanban className="h-4 w-4" />
                          ) : item.kind === "run" ? (
                            <Search className="h-4 w-4" />
                          ) : item.kind === "conversation" ? (
                            <MessageSquare className="h-4 w-4" />
                          ) : (
                            <Bookmark className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-medium text-[#F5F5F5]">
                            {item.title}
                          </p>
                          <p className="truncate text-[13px] text-[#71717A]">{item.subtitle}</p>
                        </div>
                      </div>

                      <span className="shrink-0 text-[12px] text-[#71717A]">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
