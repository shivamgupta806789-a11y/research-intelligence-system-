import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  FileText,
  Filter,
  GitCompare,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import { MarkdownText } from "@/components/chat/MarkdownText";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn, formatFindingType, formatRelativeTime, formatSimilarityPercent } from "@/lib/utils";
import type {
  ConversationItem,
  DocumentItem,
  InspectedEvidence,
  MessageItem,
  ProjectItem,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";

interface ResearchSessionViewProps {
  projects: ProjectItem[];
  allDocuments: DocumentItem[];
  selectedProjectId: string | null;
  onSelectProjectId: (projectId: string | null) => void;
  activeRun: ResearchRunItem | null;
  onRunCompleted: (run: ResearchRunItem | null) => void;
  onUpdateFinding: (finding: ResearchFindingItem) => void;
  onInspectEvidence: (evidence: InspectedEvidence) => void;
  onInspectFinding: (finding: ResearchFindingItem) => void;
  onSelectAnswerMessage: (msg: MessageItem | null) => void;
  onOpenReport: (runId: string) => void;
  onOpenCreateProject: () => void;
  onNavigateToDocuments: () => void;
  onToast: (title: string, variant?: "default" | "error") => void;
  activeConversationId: string | null;
  onSelectConversationId: (id: string | null) => void;
  prefillQuery?: string | null;
  onClearPrefillQuery?: () => void;
  autoLaunchQuery?: string | null;
  onClearAutoLaunchQuery?: () => void;
}

export function ResearchSessionView({
  projects,
  allDocuments,
  selectedProjectId,
  onSelectProjectId,
  activeRun,
  onRunCompleted,
  onUpdateFinding,
  onInspectEvidence,
  onInspectFinding,
  onSelectAnswerMessage,
  onOpenReport,
  onOpenCreateProject,
  onNavigateToDocuments,
  onToast,
  activeConversationId,
  onSelectConversationId,
  prefillQuery,
  onClearPrefillQuery,
  autoLaunchQuery,
  onClearAutoLaunchQuery,
}: ResearchSessionViewProps) {
  const [query, setQuery] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [isLoadingProjectContext, setIsLoadingProjectContext] = useState(false);
  const [projectDocs, setProjectDocs] = useState<DocumentItem[]>([]);
  const [scopedDocIds, setScopedDocIds] = useState<string[]>([]);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [projectRuns, setProjectRuns] = useState<ResearchRunItem[]>([]);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [showExpandedSources, setShowExpandedSources] = useState(false);
  const [expandedMsgSources, setExpandedMsgSources] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [newBlankMode, setNewBlankMode] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [lastFailedQuery, setLastFailedQuery] = useState<string | null>(null);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const readyGlobalDocs = useMemo(
    () => allDocuments.filter((d) => d.status === "ready"),
    [allDocuments]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  useEffect(() => {
    if (!prefillQuery) return;
    setQuery(prefillQuery);
    setNewBlankMode(false);
    onClearPrefillQuery?.();
    textareaRef.current?.focus();
  }, [prefillQuery, onClearPrefillQuery]);

  // Load project documents & runs when project changes; otherwise load general conversations.
  useEffect(() => {
    setScopedDocIds([]);
    setScopeOpen(false);
    setNewBlankMode(false);
    setGenerationError(null);
    setLastFailedQuery(null);
    if (!selectedProjectId) {
      setIsLoadingProjectContext(false);
      setLoadedProjectId(null);
      setProjectDocs([]);
      setProjectRuns([]);
      void api
        .listConversations()
        .then((res) => setConversations(res.conversations.filter((c) => !c.project_id)))
        .catch(() => {});
      return;
    }

    setIsLoadingProjectContext(true);
    void Promise.all([
      api.listProjectDocuments(selectedProjectId),
      api.listProjectResearch(selectedProjectId),
    ])
      .then(([docsRes, runsRes]) => {
        setProjectDocs(docsRes.documents.filter((d) => d.status === "ready"));
        setProjectRuns(runsRes.runs);
        setLoadedProjectId(selectedProjectId);
      })
      .catch((err) => {
        onToast(err instanceof Error ? err.message : "Failed to load project context.", "error");
      })
      .finally(() => {
        setIsLoadingProjectContext(false);
      });
  }, [selectedProjectId, allDocuments, onToast]);

  useEffect(() => {
    if (
      !autoLaunchQuery ||
      !selectedProjectId ||
      loadedProjectId !== selectedProjectId ||
      isLoadingProjectContext ||
      isRunning
    ) {
      return;
    }
    const q = autoLaunchQuery;
    onClearAutoLaunchQuery?.();
    void handleSubmitQuery(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLaunchQuery, selectedProjectId, loadedProjectId, isLoadingProjectContext, isRunning]);

  useEffect(() => {
    if (!activeConversationId || selectedProjectId) {
      if (!selectedProjectId && !activeConversationId) setMessages([]);
      return;
    }
    void api
      .getConversation(activeConversationId)
      .then((res) => setMessages(res.messages))
      .catch(() => {});
  }, [activeConversationId, selectedProjectId]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [query]);

  const availableScopeDocs = selectedProjectId ? projectDocs : readyGlobalDocs;

  // Dynamic example prompts anchored to loaded corpus filenames
  const suggestedPrompts = useMemo(() => {
    const primaryName = availableScopeDocs[0]?.filename;
    const secondaryName = availableScopeDocs[1]?.filename;
    if (primaryName && secondaryName) {
      return [
        `Compare key findings and core terminology between ${primaryName} and ${secondaryName}.`,
        `Identify supporting evidence, limitations, and unresolved knowledge gaps across these documents.`,
        `Summarize the primary methodologies, procedures, or technical specifications described across the corpus.`,
      ];
    }
    if (primaryName) {
      return [
        `Summarize the core objectives, main topics, and practical steps covered in ${primaryName}.`,
        `What technical constraints, limitations, or edge cases are highlighted in ${primaryName}?`,
        `Extract key definitions, examples, and evaluation criteria from ${primaryName}.`,
      ];
    }
    return [
      "What key themes, supporting facts, and unresolved questions emerge across my research corpus?",
      "Identify contradictions or terminology differences across uploaded sources.",
      "Summarize practical procedures and technical limitations documented in the indexed files.",
    ];
  }, [availableScopeDocs]);

  const toggleDocScope = (docId: string) => {
    setScopedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast("Copied response to clipboard.");
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onToast("Unable to access clipboard.", "error");
    }
  };

  const handleResetSession = () => {
    setGenerationError(null);
    setLastFailedQuery(null);
    if (selectedProjectId) {
      onRunCompleted(null);
      setNewBlankMode(true);
    } else {
      onSelectConversationId(null);
      setMessages([]);
    }
    setShowExpandedSources(false);
    textareaRef.current?.focus();
  };

  const handleSubmitQuery = async (overrideQuery?: string) => {
    const text = (overrideQuery ?? query).trim();
    if (!text || isRunning) return;

    if (selectedProjectId) {
      if (projectDocs.length === 0) {
        onToast(
          "Attach at least one indexed document to this project before running research.",
          "error"
        );
        return;
      }
      setIsRunning(true);
      setNewBlankMode(false);
      setGenerationError(null);
      setLastFailedQuery(null);
      if (!overrideQuery) setQuery("");
      try {
        const run = await api.executeResearch(selectedProjectId, {
          query: text,
          document_ids: scopedDocIds.length > 0 ? scopedDocIds : null,
          max_chunks: 12,
        });
        setProjectRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
        onRunCompleted(run);
        const firstCitation = run.result?.citations?.[0];
        if (firstCitation) {
          onInspectEvidence({
            source_index: firstCitation.source_index,
            document_id: firstCitation.document_id,
            document_name: firstCitation.document_name,
            chunk_id: firstCitation.chunk_id,
            chunk_index: firstCitation.chunk_index,
            page_number: firstCitation.page_number,
            section_title: firstCitation.section_title,
            excerpt: firstCitation.excerpt,
            relevance_score: firstCitation.similarity,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Research execution failed.";
        setGenerationError(msg);
        setLastFailedQuery(text);
        if (!overrideQuery) setQuery(text);
        onToast(msg, "error");
      } finally {
        setIsRunning(false);
      }
      return;
    }

    // General Document Copilot Q&A when no project is selected
    if (readyGlobalDocs.length === 0) {
      onToast("Upload at least one indexed document or select a Research Project.", "error");
      return;
    }
    setIsRunning(true);
    setGenerationError(null);
    setLastFailedQuery(null);
    if (!overrideQuery) setQuery("");
    try {
      let convId = activeConversationId;
      if (!convId) {
        const conv = await api.createConversation();
        convId = conv.id;
        onSelectConversationId(conv.id);
        setConversations((prev) => [conv, ...prev]);
      }
      const res = await api.sendMessage(convId, {
        content: text,
        document_ids: scopedDocIds.length > 0 ? scopedDocIds : null,
      });
      setMessages((prev) => [...prev, res.user_message, res.assistant_message]);
      onSelectAnswerMessage(res.assistant_message);
      setConversations((prev) => [
        res.conversation,
        ...prev.filter((c) => c.id !== res.conversation.id),
      ]);
      const firstCit = res.assistant_message.citations?.[0];
      if (firstCit) {
        onInspectEvidence({
          source_index: firstCit.source_index,
          document_id: firstCit.document_id,
          document_name: firstCit.document_name,
          chunk_id: firstCit.chunk_id,
          chunk_index: firstCit.chunk_index,
          page_number: firstCit.page_number,
          section_title: firstCit.section_title,
          excerpt: firstCit.excerpt,
          relevance_score: firstCit.similarity,
          cited_in_answer: firstCit.cited_in_answer,
          verification_status: firstCit.verification_status,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate answer.";
      setGenerationError(msg);
      setLastFailedQuery(text);
      if (!overrideQuery) setQuery(text);
      onToast(msg, "error");
    } finally {
      setIsRunning(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmitQuery();
    }
  };

  const handleSaveFinding = async (finding: ResearchFindingItem) => {
    try {
      const updated = await api.setFindingSaved(finding.id, !finding.is_saved);
      onUpdateFinding(updated);
      onToast(updated.is_saved ? "Finding saved to project." : "Removed from saved findings.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update finding.", "error");
    }
  };

  const displayedRun =
    newBlankMode
      ? null
      : activeRun && (!selectedProjectId || activeRun.project_id === selectedProjectId)
        ? activeRun
        : projectRuns[0] ?? null;

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {/* Top Workstation Toolbar */}
      <div className="shrink-0 border-b border-[#202020] bg-[#0B0B0B] px-5 py-2.5 sm:px-8 lg:px-9 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Research project scope"
              value={selectedProjectId || ""}
              onChange={(e) => {
                const val = e.target.value || null;
                onSelectProjectId(val);
              }}
              className="h-10 max-w-[230px] truncate rounded-md border border-[#292929] bg-[#111111] px-3 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="">General Corpus Q&amp;A</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  Project: {p.name} ({p.document_count} docs)
                </option>
              ))}
            </select>

            <Button
              variant="outline"
              onClick={() => setScopeOpen((prev) => !prev)}
              disabled={availableScopeDocs.length === 0}
              aria-expanded={scopeOpen}
            >
              <Filter className="h-4 w-4" />
              <span>
                {scopedDocIds.length > 0
                  ? `Scoped: ${scopedDocIds.length}`
                  : `All Docs (${availableScopeDocs.length})`}
              </span>
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", scopeOpen && "rotate-180")} />
            </Button>

            <Button variant="ghost" onClick={onOpenCreateProject} className="px-2.5">
              <Plus className="h-4 w-4" />
              <span>New Project</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={selectedProjectId ? "solid" : "default"}>
              {isRunning
                ? "Running..."
                : selectedProjectId
                  ? "Hybrid RRF"
                  : "Corpus Q&A"}
            </Badge>

            {(displayedRun || messages.length > 0) && (
              <Button variant="outline" size="sm" onClick={handleResetSession}>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>New Session</span>
              </Button>
            )}
          </div>
        </div>

        {/* Expandable Multi-Document Scope Drawer */}
        {scopeOpen && availableScopeDocs.length > 0 && (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#F5F5F5]">
                Restrict retrieval to specific documents ({scopedDocIds.length} of{" "}
                {availableScopeDocs.length} selected)
              </p>
              <div className="flex items-center gap-3 text-[13px]">
                <button
                  type="button"
                  onClick={() => setScopedDocIds(availableScopeDocs.map((d) => d.id))}
                  className="text-[#A1A1AA] hover:text-[#F5F5F5] underline cursor-pointer"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setScopedDocIds([])}
                  className="text-[#A1A1AA] hover:text-[#F5F5F5] underline cursor-pointer"
                >
                  Use all (reset)
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {availableScopeDocs.map((doc) => {
                const active = scopedDocIds.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => toggleDocScope(doc.id)}
                    title={doc.filename}
                    className={cn(
                      "inline-flex items-center gap-1.5 max-w-[260px] rounded border px-3 py-1.5 text-[13px] transition-colors cursor-pointer",
                      active
                        ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#080808] font-medium"
                        : "border-[#292929] bg-[#171717] text-[#D4D4D8] hover:border-[#71717A]"
                    )}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{doc.filename}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Main Scrollable Research Workspace */}
      <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
        <div className="w-full space-y-6">
          {generationError && (
            <div
              role="alert"
              className="flex flex-wrap items-start justify-between gap-4 rounded-md border border-[#71717A] border-l-4 border-l-[#F5F5F5] bg-[#171717] p-5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#F5F5F5]" />
                <div className="space-y-1">
                  <h2 className="text-[16px] font-semibold text-[#F5F5F5]">
                    Gemini Generation Error
                  </h2>
                  <p className="text-[14px] leading-relaxed text-[#D4D4D8]">{generationError}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {lastFailedQuery && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isRunning}
                    onClick={() => void handleSubmitQuery(lastFailedQuery)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Dismiss generation error"
                  onClick={() => setGenerationError(null)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {selectedProjectId ? (
            <>
              {/* Project Run Switcher */}
              {projectRuns.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[#71717A] mr-1">
                    Project Runs ({projectRuns.length}):
                  </span>
                  {projectRuns.slice(0, 6).map((run) => (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => {
                        setNewBlankMode(false);
                        onRunCompleted(run);
                      }}
                      className={cn(
                        "max-w-[280px] truncate rounded-md border px-3 py-1.5 text-[13px] transition-colors cursor-pointer",
                        displayedRun?.id === run.id
                          ? "border-[#F5F5F5] bg-[#1D1D1D] font-medium text-[#F5F5F5]"
                          : "border-[#202020] bg-[#111111] text-[#A1A1AA] hover:border-[#292929] hover:text-[#F5F5F5]"
                      )}
                    >
                      {run.query}
                    </button>
                  ))}
                </div>
              )}

              {/* Active Execution Progress */}
              {isRunning && (
                <div className="rounded-md border border-[#F5F5F5]/40 bg-[#111111] p-6 space-y-3">
                  <div className="flex items-center gap-3 text-[15px] font-semibold text-[#F5F5F5]">
                    <Loader2 className="h-5 w-5 animate-spin shrink-0" />
                    <span>Executing Project Research Synthesis</span>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-3 text-[13px] text-[#A1A1AA]">
                    <div className="rounded border border-[#292929] bg-[#171717] px-3.5 py-2.5">
                      1. Decomposing multi-part subquestions
                    </div>
                    <div className="rounded border border-[#292929] bg-[#171717] px-3.5 py-2.5">
                      2. Hybrid pgvector + FTS RRF search
                    </div>
                    <div className="rounded border border-[#292929] bg-[#171717] px-3.5 py-2.5">
                      3. Cross-document synthesis &amp; citations
                    </div>
                  </div>
                </div>
              )}

              {displayedRun ? (
                <div className="space-y-6">
                  {/* Research Query Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 rounded-md border border-[#292929] bg-[#111111] p-6">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#71717A]">
                        <span className="font-medium uppercase tracking-wider">Research Query</span>
                        <span>·</span>
                        <span>{formatRelativeTime(displayedRun.created_at)}</span>
                        {displayedRun.model_name && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[#A1A1AA]">
                              {displayedRun.model_name}
                            </span>
                          </>
                        )}
                      </div>
                      <h1 className="text-[22px] sm:text-[24px] font-semibold leading-snug text-[#F5F5F5]">
                        {displayedRun.query}
                      </h1>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {displayedRun.result?.executive_answer && (
                        <Button
                          variant="outline"
                          onClick={() =>
                            void handleCopyText(
                              displayedRun.id,
                              displayedRun.result.executive_answer || ""
                            )
                          }
                        >
                          {copiedId === displayedRun.id ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          <span>{copiedId === displayedRun.id ? "Copied" : "Copy Response"}</span>
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => onOpenReport(displayedRun.id)}>
                        <FileSpreadsheet className="h-4 w-4" />
                        <span>Research Brief</span>
                      </Button>
                    </div>
                  </div>

                  {/* Query Plan & Hybrid Retrieval Telemetry */}
                  {displayedRun.retrieval_metadata?.plan && (
                    <div className="rounded-md border border-[#202020] bg-[#111111] p-6 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F5F5F5]">
                          <Layers className="h-4 w-4 text-[#A1A1AA]" />
                          <span>
                            Query Plan · {displayedRun.retrieval_metadata.plan.intent}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] text-[#71717A]">
                          <span>
                            Subqueries: {displayedRun.retrieval_metadata.subquery_count ?? 1}
                          </span>
                          <span>Vector: {displayedRun.retrieval_metadata.vector_hits ?? 0}</span>
                          <span>FTS: {displayedRun.retrieval_metadata.fts_hits ?? 0}</span>
                          <span>
                            Unique: {displayedRun.retrieval_metadata.unique_candidates ?? 0}
                          </span>
                          <span>{displayedRun.retrieval_metadata.latency_ms ?? 0} ms</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {displayedRun.retrieval_metadata.plan.subquestions.map((sq, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-[#292929] bg-[#171717] px-3 py-1.5 text-[13px] text-[#E4E4E7]"
                          >
                            {idx + 1}. {sq.question}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Grounded Synthesis Answer + Citations + Expandable Evidence */}
                  {displayedRun.status === "failed" || !displayedRun.result?.executive_answer ? (
                    <div
                      role="alert"
                      className="rounded-md border border-[#71717A] bg-[#111111] p-6 space-y-3"
                    >
                      <div className="flex items-center gap-2.5 text-[16px] font-semibold text-[#F5F5F5]">
                        <AlertTriangle className="h-5 w-5" />
                        <span>Research Synthesis Failed</span>
                      </div>
                      <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                        {displayedRun.result?.error ||
                          "Generation did not complete cleanly. Retry the query or check Settings -> Test Generation Models."}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isRunning}
                        onClick={() => void handleSubmitQuery(displayedRun.query)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Retry Research Query</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
                        Grounded Synthesis
                      </h2>
                      {displayedRun.result?.citation_validation && (
                        <Badge variant="default">
                          {displayedRun.result.citation_validation.validated_citations ?? 0}{" "}
                          verified citations
                        </Badge>
                      )}
                    </div>

                    <MarkdownText
                      content={displayedRun.result?.executive_answer || ""}
                      onCitationClick={(sourceIndex) => {
                        const cit = displayedRun.result?.citations?.find(
                          (c) => c.source_index === sourceIndex
                        );
                        if (cit) {
                          onInspectEvidence({
                            source_index: cit.source_index,
                            document_id: cit.document_id,
                            document_name: cit.document_name,
                            chunk_id: cit.chunk_id,
                            chunk_index: cit.chunk_index,
                            page_number: cit.page_number,
                            section_title: cit.section_title,
                            excerpt: cit.excerpt,
                            relevance_score: cit.similarity,
                          });
                        }
                      }}
                    />

                    {displayedRun.result?.citations && displayedRun.result.citations.length > 0 && (
                      <div className="border-t border-[#202020] pt-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                            Verified Citations ({displayedRun.result.citations.length})
                          </p>
                          <button
                            type="button"
                            onClick={() => setShowExpandedSources((prev) => !prev)}
                            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                          >
                            <span>
                              {showExpandedSources
                                ? "Collapse Excerpts"
                                : "Expand Source Excerpts"}
                            </span>
                            {showExpandedSources ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {displayedRun.result.citations.map((cit) => (
                            <button
                              key={cit.chunk_id}
                              type="button"
                              title={`${cit.document_name} · ${cit.page_number !== null ? `Page ${cit.page_number}` : "Page numbers unavailable"} · ${formatSimilarityPercent(cit.similarity)}`}
                              onClick={() =>
                                onInspectEvidence({
                                  source_index: cit.source_index,
                                  document_id: cit.document_id,
                                  document_name: cit.document_name,
                                  chunk_id: cit.chunk_id,
                                  chunk_index: cit.chunk_index,
                                  page_number: cit.page_number,
                                  section_title: cit.section_title,
                                  excerpt: cit.excerpt,
                                  relevance_score: cit.similarity,
                                })
                              }
                              className="inline-flex items-center gap-2 rounded-md border border-[#292929] bg-[#171717] px-3 py-1.5 text-[13px] text-[#F5F5F5] hover:border-[#F5F5F5] hover:bg-[#242424] cursor-pointer"
                            >
                              <span className="font-mono text-[12px] font-semibold">
                                [{cit.source_index}]
                              </span>
                              <span className="max-w-[220px] truncate">{cit.document_name}</span>
                              <span className="text-[12px] text-[#A1A1AA]">
                                · {cit.page_number !== null ? `p. ${cit.page_number}` : "No page #"}
                              </span>
                            </button>
                          ))}
                        </div>

                        {showExpandedSources && (
                          <div className="grid gap-3 pt-2 md:grid-cols-2">
                            {displayedRun.result.citations.map((cit) => (
                              <div
                                key={cit.chunk_id}
                                className="rounded-md border border-[#202020] bg-[#171717] p-4 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-[12px] font-semibold text-[#F5F5F5]">
                                    [Source {cit.source_index}] · {cit.document_name}
                                  </span>
                                  <span className="font-mono text-[12px] text-[#71717A]">
                                    {formatSimilarityPercent(cit.similarity)}
                                  </span>
                                </div>
                                <p className="text-[12px] text-[#71717A]">
                                  {cit.page_number !== null
                                    ? `Page ${cit.page_number}`
                                    : "Page # unavailable"}
                                  {cit.section_title ? ` · ${cit.section_title}` : ""} · Chunk #
                                  {cit.chunk_index + 1}
                                </p>
                                <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                                  &ldquo;{cit.excerpt}&rdquo;
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    </div>
                  )}

                  {/* Cross-Document Synthesis */}
                  {displayedRun.result?.cross_document_synthesis && (
                    <div className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4">
                      <div className="flex items-center gap-2.5">
                        <GitCompare className="h-5 w-5 text-[#A1A1AA]" />
                        <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
                          Cross-Document Synthesis
                        </h2>
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        {(
                          [
                            ["Repeated Themes", displayedRun.result.cross_document_synthesis.repeated_themes],
                            ["Genuine Contradictions", displayedRun.result.cross_document_synthesis.contradictions],
                            ["Terminology Differences", displayedRun.result.cross_document_synthesis.terminology_differences],
                            ["Directly Supported Facts", displayedRun.result.cross_document_synthesis.direct_facts],
                            ["Interpretations", displayedRun.result.cross_document_synthesis.interpretations],
                            ["Unresolved Questions & Gaps", displayedRun.result.cross_document_synthesis.unresolved_questions],
                          ] as Array<[string, string[] | undefined]>
                        ).map(([title, items]) => (
                          <div
                            key={title}
                            className="rounded-md border border-[#202020] bg-[#171717] p-4 space-y-2"
                          >
                            <h3 className="text-[15px] font-semibold text-[#F5F5F5]">{title}</h3>
                            {items && items.length > 0 ? (
                              <ul className="space-y-1.5 text-[14px] leading-relaxed text-[#D4D4D8]">
                                {items.map((item, idx) => (
                                  <li key={idx}>• {item}</li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-[13px] text-[#71717A]">None identified.</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Extracted Structured Findings */}
                  {displayedRun.findings.length > 0 && (
                    <div className="space-y-3.5">
                      <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
                        Extracted Findings ({displayedRun.findings.length})
                      </h2>
                      <div className="space-y-3">
                        {displayedRun.findings.map((finding) => (
                          <div
                            key={finding.id}
                            className={cn(
                              "rounded-md border bg-[#111111] p-5 space-y-3",
                              finding.finding_type === "contradicting"
                                ? "border-[#71717A] border-l-4 border-l-[#F5F5F5]"
                                : finding.finding_type === "knowledge_gap" ||
                                    finding.finding_type === "limitation"
                                  ? "border-dashed border-[#71717A]"
                                  : "border-[#292929]"
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="solid">
                                  {formatFindingType(finding.finding_type)}
                                </Badge>
                                <Badge variant="default">conf: {finding.confidence}</Badge>
                                <span className="text-[13px] text-[#71717A]">
                                  {finding.evidence.length} evidence links
                                </span>
                              </div>
                              <Button
                                variant={finding.is_saved ? "default" : "outline"}
                                size="sm"
                                onClick={() => void handleSaveFinding(finding)}
                              >
                                <Bookmark className="h-3.5 w-3.5" />
                                <span>{finding.is_saved ? "Saved" : "Save Finding"}</span>
                              </Button>
                            </div>
                            <button
                              type="button"
                              onClick={() => onInspectFinding(finding)}
                              className="block w-full text-left cursor-pointer"
                            >
                              <h3 className="text-[16px] font-semibold text-[#F5F5F5] hover:underline">
                                {finding.claim}
                              </h3>
                            </button>
                            <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                              {finding.description}
                            </p>
                            <p className="text-[13px] text-[#A1A1AA]">{finding.explanation}</p>
                            {finding.evidence.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {finding.evidence.map((ev) => (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    onClick={() =>
                                      onInspectEvidence({
                                        document_id: ev.document_id,
                                        document_name: ev.document_name,
                                        chunk_id: ev.chunk_id,
                                        chunk_index: ev.chunk_index,
                                        page_number: ev.page_number,
                                        section_title: ev.section_title,
                                        excerpt: ev.excerpt,
                                        relevance_score: ev.relevance_score,
                                        relationship: ev.relationship,
                                        finding_claim: finding.claim,
                                      })
                                    }
                                    className="rounded border border-[#292929] bg-[#171717] px-2.5 py-1.5 text-[12px] text-[#F5F5F5] hover:border-[#F5F5F5] cursor-pointer"
                                  >
                                    {ev.document_name}
                                    {ev.page_number !== null ? ` · p. ${ev.page_number}` : ""} (
                                    {ev.relationship})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Follow-Up Investigations */}
                  {displayedRun.result?.related_questions &&
                    displayedRun.result.related_questions.length > 0 && (
                      <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-3">
                        <h3 className="text-[15px] font-semibold text-[#F5F5F5]">
                          Continue Research with Follow-Up Questions
                        </h3>
                        <div className="flex flex-wrap gap-2.5">
                          {displayedRun.result.related_questions.map((rq, idx) => (
                            <button
                              key={idx}
                              type="button"
                              disabled={isRunning}
                              onClick={() => void handleSubmitQuery(rq)}
                              className="rounded-md border border-[#292929] bg-[#171717] px-3.5 py-2 text-left text-[14px] text-[#E4E4E7] hover:border-[#F5F5F5] hover:bg-[#242424] cursor-pointer"
                            >
                              {rq}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              ) : (
                !isRunning && (
                  <div className="rounded-md border border-[#292929] bg-[#111111] p-7 sm:p-8 space-y-6">
                    {isLoadingProjectContext ? (
                      <div className="flex items-center justify-center gap-3 py-8 text-[15px] text-[#A1A1AA]">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Loading project documents and runs...</span>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-[13px] font-medium uppercase tracking-wider text-[#71717A]">
                            <Sparkles className="h-4 w-4 text-[#A1A1AA]" />
                            <span>Project Research Workstation</span>
                          </div>
                          <h1 className="text-[26px] font-semibold text-[#F5F5F5]">
                            {selectedProject?.name || "Project Investigation"}
                          </h1>
                          <p className="max-w-3xl text-[15px] leading-relaxed text-[#A1A1AA]">
                            {projectDocs.length === 0
                              ? "No indexed documents are attached to this project yet. Attach documents from All Documents or upload new sources to begin synthesis."
                              : `Ask complex questions across ${projectDocs.length} indexed source document(s). The workstation decomposes subquestions, runs hybrid pgvector + PostgreSQL FTS retrieval, compares documents, and verifies inline citations.`}
                          </p>
                        </div>

                        {projectDocs.length === 0 ? (
                          <div className="flex flex-wrap gap-3">
                            <Button onClick={onNavigateToDocuments}>
                              <FileText className="h-4 w-4" />
                              <span>Open Document Library</span>
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <p className="text-[13px] font-medium uppercase tracking-wider text-[#71717A]">
                              Suggested Research Questions (click to run)
                            </p>
                            <div className="grid gap-3 md:grid-cols-3">
                              {suggestedPrompts.map((prompt, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={isRunning}
                                  onClick={() => void handleSubmitQuery(prompt)}
                                  className="flex flex-col justify-between rounded-md border border-[#292929] bg-[#171717] p-4 text-left text-[14px] leading-relaxed text-[#E4E4E7] transition-colors hover:border-[#F5F5F5] hover:bg-[#202020] cursor-pointer"
                                >
                                  <span>{prompt}</span>
                                  <span className="mt-3 text-[12px] font-medium text-[#A1A1AA]">
                                    Run analysis →
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              )}
            </>
          ) : (
            /* General Corpus Q&A Mode (no project selected) */
            <div className="space-y-6">
              {conversations.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[#71717A] mr-1">
                    Recent Threads ({conversations.length}):
                  </span>
                  {conversations.slice(0, 6).map((conv) => (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => onSelectConversationId(conv.id)}
                      className={cn(
                        "max-w-[260px] truncate rounded-md border px-3 py-1.5 text-[13px] cursor-pointer",
                        activeConversationId === conv.id
                          ? "border-[#F5F5F5] bg-[#1D1D1D] font-medium text-[#F5F5F5]"
                          : "border-[#202020] bg-[#111111] text-[#A1A1AA] hover:border-[#292929] hover:text-[#F5F5F5]"
                      )}
                    >
                      {conv.title}
                    </button>
                  ))}
                  {activeConversationId && (
                    <button
                      type="button"
                      onClick={() => onSelectConversationId(null)}
                      className="text-[13px] text-[#A1A1AA] underline hover:text-[#F5F5F5] cursor-pointer ml-1"
                    >
                      New thread
                    </button>
                  )}
                </div>
              )}

              {messages.length === 0 && !isRunning ? (
                <div className="rounded-md border border-[#292929] bg-[#111111] p-7 sm:p-8 space-y-6">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-[13px] font-medium uppercase tracking-wider text-[#71717A]">
                      <Search className="h-4 w-4 text-[#A1A1AA]" />
                      <span>Research Workstation · General Corpus Q&amp;A</span>
                    </div>
                    <h1 className="text-[26px] sm:text-[28px] font-semibold leading-tight text-[#F5F5F5]">
                      Ask grounded questions or switch to a Research Project
                    </h1>
                    <p className="max-w-3xl text-[15px] leading-relaxed text-[#A1A1AA]">
                      {readyGlobalDocs.length === 0
                        ? "Upload at least one PDF, DOCX, or TXT document in All Documents to start querying your corpus."
                        : `Currently searching across ${readyGlobalDocs.length} ready document(s) in your library. For full query planning, structured findings, and Research Brief exports, select or create a Research Project above.`}
                    </p>
                  </div>

                  {readyGlobalDocs.length === 0 ? (
                    <div className="flex flex-wrap gap-3">
                      <Button onClick={onNavigateToDocuments}>
                        <FileText className="h-4 w-4" />
                        <span>Upload Documents</span>
                      </Button>
                      <Button variant="outline" onClick={onOpenCreateProject}>
                        <Plus className="h-4 w-4" />
                        <span>Create Project</span>
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-3">
                        <p className="text-[13px] font-medium uppercase tracking-wider text-[#71717A]">
                          Example Questions Based on Your Corpus (click to ask)
                        </p>
                        <div className="grid gap-3 md:grid-cols-3">
                          {suggestedPrompts.map((prompt, idx) => (
                            <button
                              key={idx}
                              type="button"
                              disabled={isRunning}
                              onClick={() => void handleSubmitQuery(prompt)}
                              className="flex flex-col justify-between rounded-md border border-[#292929] bg-[#171717] p-4 text-left text-[14px] leading-relaxed text-[#E4E4E7] transition-colors hover:border-[#F5F5F5] hover:bg-[#202020] cursor-pointer"
                            >
                              <span>{prompt}</span>
                              <span className="mt-3 text-[12px] font-medium text-[#A1A1AA]">
                                Ask question →
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {projects.length === 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#202020] bg-[#171717] px-4 py-3.5 text-[14px]">
                          <span className="text-[#A1A1AA]">
                            Want multi-document synthesis, structured findings, and PDF Research Briefs?
                          </span>
                          <Button size="sm" variant="outline" onClick={onOpenCreateProject}>
                            <Plus className="h-3.5 w-3.5" />
                            <span>Create Research Project</span>
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-5">
                  {messages.map((msg) =>
                    msg.role === "user" ? (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-md border border-[#292929] bg-[#171717] px-5 py-3.5 text-[15px] leading-relaxed text-[#F5F5F5]">
                          {msg.content}
                        </div>
                      </div>
                    ) : (
                      <div
                        key={msg.id}
                        className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                            Grounded Answer
                          </span>
                          <div className="flex items-center gap-1.5">
                            {msg.citations.length > 0 && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  onSelectAnswerMessage(msg);
                                  const firstCit = msg.citations[0];
                                  if (firstCit) {
                                    onInspectEvidence({
                                      source_index: firstCit.source_index,
                                      document_id: firstCit.document_id,
                                      document_name: firstCit.document_name,
                                      chunk_id: firstCit.chunk_id,
                                      chunk_index: firstCit.chunk_index,
                                      page_number: firstCit.page_number,
                                      section_title: firstCit.section_title,
                                      excerpt: firstCit.excerpt,
                                      relevance_score: firstCit.similarity,
                                      cited_in_answer: firstCit.cited_in_answer,
                                      verification_status: firstCit.verification_status,
                                    });
                                  }
                                }}
                              >
                                <span>Inspect Citations</span>
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleCopyText(msg.id, msg.content)}
                            >
                            {copiedId === msg.id ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedId === msg.id ? "Copied" : "Copy"}</span>
                          </Button>
                          </div>
                        </div>

                        <MarkdownText
                          content={msg.content}
                          onCitationClick={(idx) => {
                            onSelectAnswerMessage(msg);
                            const cit = msg.citations.find((c) => c.source_index === idx);
                            if (cit) {
                              onInspectEvidence({
                                source_index: cit.source_index,
                                document_id: cit.document_id,
                                document_name: cit.document_name,
                                chunk_id: cit.chunk_id,
                                chunk_index: cit.chunk_index,
                                page_number: cit.page_number,
                                section_title: cit.section_title,
                                excerpt: cit.excerpt,
                                relevance_score: cit.similarity,
                                cited_in_answer: cit.cited_in_answer,
                                verification_status: cit.verification_status,
                              });
                            }
                          }}
                        />

                        {msg.citations.length > 0 && (
                          <div className="border-t border-[#202020] pt-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                                Sources ({msg.citations.length})
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMsgSources((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="text-[13px] font-medium text-[#A1A1AA] hover:text-[#F5F5F5] cursor-pointer"
                              >
                                {expandedMsgSources[msg.id]
                                  ? "Hide Excerpts"
                                  : "Expand Excerpts"}
                              </button>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {msg.citations.map((cit) => (
                                <button
                                  key={cit.chunk_id}
                                  type="button"
                                  onClick={() =>
                                    onInspectEvidence({
                                      source_index: cit.source_index,
                                      document_id: cit.document_id,
                                      document_name: cit.document_name,
                                      chunk_id: cit.chunk_id,
                                      chunk_index: cit.chunk_index,
                                      page_number: cit.page_number,
                                      section_title: cit.section_title,
                                      excerpt: cit.excerpt,
                                      relevance_score: cit.similarity,
                                    })
                                  }
                                  className="rounded-md border border-[#292929] bg-[#171717] px-3 py-1.5 text-[13px] text-[#F5F5F5] hover:border-[#F5F5F5] cursor-pointer"
                                >
                                  [{cit.source_index}] {cit.document_name}{" "}
                                  {cit.page_number !== null
                                    ? `· p. ${cit.page_number}`
                                    : "· No page #"}
                                </button>
                              ))}
                            </div>

                            {expandedMsgSources[msg.id] && (
                              <div className="grid gap-3 pt-1 md:grid-cols-2">
                                {msg.citations.map((cit) => (
                                  <div
                                    key={cit.chunk_id}
                                    className="rounded border border-[#202020] bg-[#171717] p-3.5 space-y-1.5"
                                  >
                                    <p className="text-[13px] font-semibold text-[#F5F5F5]">
                                      [{cit.source_index}] {cit.document_name}
                                    </p>
                                    <p className="text-[12px] text-[#71717A]">
                                      {cit.page_number !== null
                                        ? `Page ${cit.page_number}`
                                        : "Page # unavailable"}{" "}
                                      · Chunk #{cit.chunk_index + 1} ·{" "}
                                      {formatSimilarityPercent(cit.similarity)}
                                    </p>
                                    <p className="text-[13px] leading-relaxed text-[#D4D4D8]">
                                      &ldquo;{cit.excerpt}&rdquo;
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  )}

                  {isRunning && (
                    <div className="rounded-md border border-[#292929] bg-[#111111] p-5 text-[14px] text-[#A1A1AA]">
                      <Loader2 className="mr-2.5 inline h-4 w-4 animate-spin" />
                      Retrieving passages and generating grounded answer...
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Prominent Fixed Bottom Research Composer */}
      <div className="shrink-0 border-t border-[#202020] bg-[#0B0B0B] px-5 py-3 sm:px-8 lg:px-9">
        <div className="w-full rounded-md border border-[#292929] bg-[#111111] p-3 focus-within:border-[#F5F5F5]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isRunning}
            placeholder={
              selectedProjectId
                ? "Ask a complex research question to decompose, retrieve via hybrid RRF, and synthesize... (Enter to run, Shift+Enter for newline)"
                : "Ask a follow-up or corpus-wide question across indexed documents... (Enter to send, Shift+Enter for newline)"
            }
            className="min-h-[40px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#F5F5F5] placeholder:text-[#71717A] focus:outline-none disabled:opacity-50"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#71717A]">
            <span>
              {selectedProjectId
                ? isLoadingProjectContext
                  ? "Loading project documents..."
                  : `Project isolated · ${scopedDocIds.length > 0 ? `${scopedDocIds.length} selected` : `all ${projectDocs.length} project docs`}`
                : `General Q&A · ${scopedDocIds.length > 0 ? `${scopedDocIds.length} selected` : `all ${readyGlobalDocs.length} ready docs`}`}
            </span>
            <Button disabled={!query.trim() || isRunning} onClick={() => void handleSubmitQuery()}>
              {isRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
              <span>{isRunning ? "Analyzing..." : selectedProjectId ? "Run Research" : "Send"}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
