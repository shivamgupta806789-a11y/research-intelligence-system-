import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  GitCompare,
  HelpCircle,
  Layers,
  ListChecks,
  Loader2,
  Play,
  ShieldCheck,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { api } from "@/lib/api";
import { cn, formatFindingType, formatSimilarityPercent } from "@/lib/utils";
import type {
  Citation,
  DocumentChunkContextItem,
  FindingType,
  InspectedEvidence,
  MessageItem,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";
import type { AppRoute } from "@/components/layout/Sidebar";

interface RightIntelligencePanelProps {
  open: boolean;
  onToggleOpen: () => void;
  activeRoute: AppRoute;
  selectedRun: ResearchRunItem | null;
  selectedAnswer: MessageItem | null;
  inspectedEvidence: InspectedEvidence | null;
  inspectedFinding: ResearchFindingItem | null;
  onSelectEvidence: (evidence: InspectedEvidence) => void;
  onSelectFinding: (finding: ResearchFindingItem | null) => void;
  onToggleSaveFinding: (finding: ResearchFindingItem) => Promise<void>;
  onOpenDocument: (documentId: string) => void;
  onLaunchFollowUp: (question: string, projectId: string) => void;
  onToast: (title: string, variant?: "default" | "error") => void;
}

type InspectorTab = "evidence" | "findings" | "gaps";

function formatVerificationLabel(status?: string, citedInAnswer?: boolean): string {
  if (status === "verified_cited" || citedInAnswer === true) {
    return "Verified · Cited in Answer";
  }
  if (status === "verified_finding_support") {
    return "Verified · Finding Evidence";
  }
  if (status === "verified_retrieved") {
    return "Verified · Retrieved Chunk";
  }
  return "Verified · Stored Chunk";
}

function buildFormattedCitation(ev: {
  source_index?: number;
  document_name: string;
  page_number: number | null;
  section_title: string | null;
  chunk_index: number;
  excerpt: string;
}): string {
  const prefix = ev.source_index !== undefined ? `[Source ${ev.source_index}] ` : "";
  const pagePart =
    ev.page_number !== null ? `Page ${ev.page_number}` : "Page numbers unavailable";
  const secPart = ev.section_title ? `, Section: ${ev.section_title}` : "";
  return `${prefix}${ev.document_name} (${pagePart}${secPart}, Chunk #${ev.chunk_index + 1}): "${ev.excerpt}"`;
}

function getPageSpecificEmptyMessage(route: AppRoute): string {
  switch (route) {
    case "research":
      return "No research answer or citation is selected yet. Run a query or select a previous run to inspect citations, findings, and knowledge gaps.";
    case "history":
      return "Select a research run from the history list (click Inspect or Reopen) to audit its citations, extracted findings, and gaps.";
    case "findings":
      return "Select a finding card or click Inspect Finding to examine its underlying evidence chunks and cross-document alignment.";
    case "projects":
    case "project_detail":
      return "Select a research run or finding inside this project workspace to inspect its citations, synthesis comparisons, and gaps.";
    case "documents":
      return "No active research run or citation selected. Select a run or finding to trace document passages back to library sources.";
    case "report":
      return "Inspect citations or findings from the underlying research run to trace source provenance.";
    case "dashboard":
    default:
      return "No research run, finding, or citation is currently selected. Select a recent research run or saved finding to inspect its evidence.";
  }
}

function ExcerptContent({ text }: { text: string }) {
  const paragraphs = text.trim().split(/\n\n+/);
  return (
    <div className="space-y-2.5 text-[14px] leading-[1.65] text-[#E4E4E7]">
      {paragraphs.map((para, idx) => {
        const lines = para.split("\n");
        const isTabular = lines.some((l) => l.includes(" | "));
        if (isTabular) {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded border border-[#292929] bg-[#080808] px-3 py-2.5 font-mono text-[13px] leading-relaxed text-[#F5F5F5]"
            >
              {lines.map((line, lIdx) => (
                <div key={lIdx} className="whitespace-pre-wrap">
                  {line}
                </div>
              ))}
            </div>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap">
            {para}
          </p>
        );
      })}
    </div>
  );
}

export function RightIntelligencePanel({
  open,
  onToggleOpen,
  activeRoute,
  selectedRun,
  selectedAnswer,
  inspectedEvidence,
  inspectedFinding,
  onSelectEvidence,
  onSelectFinding,
  onToggleSaveFinding,
  onOpenDocument,
  onLaunchFollowUp,
  onToast,
}: RightIntelligencePanelProps) {
  const [tab, setTab] = useState<InspectorTab>("evidence");
  const [categoryFilter, setCategoryFilter] = useState<"all" | FindingType>("all");
  const [expandedFindingIds, setExpandedFindingIds] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingFindingId, setSavingFindingId] = useState<string | null>(null);

  // Real chunk-context reader state backed by GET /api/documents/{id}/chunks
  const [contextChunks, setContextChunks] = useState<DocumentChunkContextItem[] | null>(null);
  const [contextDocName, setContextDocName] = useState<string | null>(null);
  const [isLoadingContext, setIsLoadingContext] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  // Clear stale chunk-context reader when inspected evidence switches to another chunk
  useEffect(() => {
    setContextChunks(null);
    setContextDocName(null);
    setContextOpen(false);
  }, [inspectedEvidence?.chunk_id]);

  // Auto-expand currently inspected finding inside Findings tab so its linked evidence is visible
  useEffect(() => {
    if (inspectedFinding && !expandedFindingIds.includes(inspectedFinding.id)) {
      setExpandedFindingIds((prev) => [...prev, inspectedFinding.id]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedFinding?.id]);

  if (!open) {
    return (
      <div className="hidden xl:flex flex-col items-center border-l border-[#202020] bg-[#0B0B0B] px-2 py-3.5">
        <button
          type="button"
          onClick={onToggleOpen}
          title="Open Intelligence Inspector"
          aria-label="Open Intelligence Inspector"
          className="flex h-8 w-8 items-center justify-center rounded-md text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5] cursor-pointer"
        >
          <Layers className="h-4 w-4" />
        </button>
      </div>
    );
  }

  // Citations come strictly from selectedRun, or selectedAnswer (Q&A), or inspectedFinding.evidence
  const citations: Citation[] = useMemo(() => {
    if (selectedRun?.result?.citations && selectedRun.result.citations.length > 0) {
      return selectedRun.result.citations;
    }
    if (selectedAnswer?.citations && selectedAnswer.citations.length > 0) {
      return selectedAnswer.citations;
    }
    if (inspectedFinding && inspectedFinding.evidence.length > 0) {
      return inspectedFinding.evidence.map((ev, idx) => ({
        source_index: idx + 1,
        document_id: ev.document_id,
        document_name: ev.document_name,
        chunk_id: ev.chunk_id,
        chunk_index: ev.chunk_index,
        page_number: ev.page_number,
        section_title: ev.section_title,
        similarity: ev.relevance_score,
        excerpt: ev.excerpt,
        cited_in_findings: true,
        verification_status: "verified_finding_support",
      }));
    }
    return [];
  }, [selectedRun, selectedAnswer, inspectedFinding]);

  // Findings strictly from selectedRun or inspectedFinding (never unrelated global lists)
  const scopedFindings: ResearchFindingItem[] = useMemo(() => {
    if (selectedRun) return selectedRun.findings;
    if (inspectedFinding) return [inspectedFinding];
    return [];
  }, [selectedRun, inspectedFinding]);

  const filteredFindings = useMemo(() => {
    if (categoryFilter === "all") return scopedFindings;
    return scopedFindings.filter((f) => f.finding_type === categoryFilter);
  }, [scopedFindings, categoryFilter]);

  const synthesis = selectedRun?.result?.cross_document_synthesis;
  const plan = selectedRun?.retrieval_metadata?.plan;
  const relatedQuestions = selectedRun?.result?.related_questions ?? [];
  const gapFindings = useMemo(
    () =>
      (selectedRun?.findings ?? []).filter(
        (f) => f.finding_type === "knowledge_gap" || f.finding_type === "limitation"
      ),
    [selectedRun]
  );

  const matchedCitation = inspectedEvidence
    ? citations.find((c) => c.chunk_id === inspectedEvidence.chunk_id)
    : undefined;

  const activeVerificationStatus =
    inspectedEvidence?.verification_status ?? matchedCitation?.verification_status;
  const activeCitedInAnswer =
    inspectedEvidence?.cited_in_answer ?? matchedCitation?.cited_in_answer;

  const contextLabel = selectedRun
    ? `Run: ${selectedRun.query}`
    : inspectedFinding
      ? `Finding: ${inspectedFinding.claim}`
      : selectedAnswer
        ? "Q&A Answer Citations"
        : inspectedEvidence
          ? `Source: ${inspectedEvidence.document_name}`
          : null;

  const toggleFindingExpanded = (findingId: string) => {
    setExpandedFindingIds((prev) =>
      prev.includes(findingId) ? prev.filter((id) => id !== findingId) : [...prev, findingId]
    );
  };

  const handleCopy = async (id: string, text: string, label = "Copied citation.") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(label);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onToast("Clipboard access unavailable.", "error");
    }
  };

  const handleOpenSourceContext = async (ev: InspectedEvidence) => {
    if (contextOpen && contextChunks) {
      setContextOpen(false);
      return;
    }
    setContextOpen(true);
    setIsLoadingContext(true);
    try {
      const res = await api.getDocumentChunks(ev.document_id, ev.chunk_index, 1);
      setContextChunks(res.chunks);
      setContextDocName(res.filename);
    } catch (err) {
      setContextOpen(false);
      onToast(
        err instanceof Error ? err.message : "Failed to load surrounding document chunks.",
        "error"
      );
    } finally {
      setIsLoadingContext(false);
    }
  };

  const handleToggleSave = async (finding: ResearchFindingItem) => {
    setSavingFindingId(finding.id);
    try {
      await onToggleSaveFinding(finding);
    } finally {
      setSavingFindingId(null);
    }
  };

  const emptyMessage = getPageSpecificEmptyMessage(activeRoute);

  return (
    <aside className="flex h-full w-full sm:w-[360px] xl:w-[348px] 2xl:w-[388px] shrink-0 flex-col border-l border-[#202020] bg-[#0B0B0B]">
      {/* Fixed Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#202020] px-4">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
          <span className="truncate text-[14px] font-semibold text-[#F5F5F5]">
            Intelligence Inspector
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleOpen}
          aria-label="Close intelligence panel"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Active Selection Context Strip */}
      {contextLabel && (
        <div className="shrink-0 border-b border-[#202020] bg-[#111111] px-4 py-2 text-[12px] text-[#A1A1AA]">
          <p className="truncate" title={contextLabel}>
            {contextLabel}
          </p>
        </div>
      )}

      {/* Fixed Tabs */}
      <div className="grid shrink-0 grid-cols-3 border-b border-[#202020] bg-[#0B0B0B] px-3 pt-2.5">
        {(
          [
            { id: "evidence", label: `Evidence (${citations.length})` },
            { id: "findings", label: `Findings (${scopedFindings.length})` },
            { id: "gaps", label: "Gaps & Plan" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "border-b-2 pb-2.5 text-[13px] font-medium transition-colors cursor-pointer",
              tab === item.id
                ? "border-[#F5F5F5] text-[#F5F5F5]"
                : "border-transparent text-[#71717A] hover:text-[#A1A1AA]"
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Independently Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* ======================== TAB 1: EVIDENCE ======================== */}
        {tab === "evidence" && (
          <>
            {inspectedEvidence ? (
              <div className="space-y-3.5">
                <div className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3.5">
                  <div className="flex items-start gap-2.5">
                    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#F5F5F5]" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="break-words text-[15px] font-semibold leading-snug text-[#F5F5F5]">
                        {inspectedEvidence.document_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inspectedEvidence.source_index !== undefined && (
                          <Badge variant="solid">Source {inspectedEvidence.source_index}</Badge>
                        )}
                        <Badge variant="default">
                          {formatVerificationLabel(activeVerificationStatus, activeCitedInAnswer)}
                        </Badge>
                        <Badge variant="muted">
                          {formatSimilarityPercent(inspectedEvidence.relevance_score)} match
                        </Badge>
                      </div>
                    </div>
                  </div>

                  <Separator />

                  <div className="grid grid-cols-2 gap-3 text-[13px]">
                    <div>
                      <span className="text-[12px] text-[#71717A]">Page</span>
                      <p className="mt-0.5 font-medium text-[#F5F5F5]">
                        {inspectedEvidence.page_number !== null
                          ? `Page ${inspectedEvidence.page_number}`
                          : "Page numbers unavailable"}
                      </p>
                    </div>
                    <div>
                      <span className="text-[12px] text-[#71717A]">Location</span>
                      <p className="mt-0.5 font-mono text-[#F5F5F5]">
                        Chunk #{inspectedEvidence.chunk_index + 1}
                      </p>
                    </div>

                    {inspectedEvidence.section_title && (
                      <div className="col-span-2">
                        <span className="text-[12px] text-[#71717A]">Section</span>
                        <p className="mt-0.5 text-[14px] text-[#F5F5F5]">
                          {inspectedEvidence.section_title}
                        </p>
                      </div>
                    )}

                    {(matchedCitation?.vector_score !== undefined ||
                      matchedCitation?.fts_score !== undefined ||
                      matchedCitation?.rrf_score !== undefined) && (
                      <div className="col-span-2 rounded border border-[#202020] bg-[#171717] px-3 py-2">
                        <span className="text-[12px] text-[#71717A]">Retrieval Scores</span>
                        <div className="mt-1 flex flex-wrap gap-3 font-mono text-[12px] text-[#D4D4D8]">
                          {matchedCitation.vector_score !== undefined && (
                            <span>Vec: {matchedCitation.vector_score.toFixed(3)}</span>
                          )}
                          {matchedCitation.fts_score !== undefined && (
                            <span>FTS: {matchedCitation.fts_score.toFixed(3)}</span>
                          )}
                          {matchedCitation.rrf_score !== undefined && (
                            <span>RRF: {matchedCitation.rrf_score.toFixed(4)}</span>
                          )}
                        </div>
                      </div>
                    )}

                    {inspectedEvidence.relationship && (
                      <div className="col-span-2">
                        <span className="text-[12px] text-[#71717A]">Linked Finding Relation</span>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <Badge variant="default">{inspectedEvidence.relationship}</Badge>
                          {inspectedEvidence.finding_claim && (
                            <span className="text-[13px] text-[#D4D4D8]">
                              {inspectedEvidence.finding_claim}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Excerpt */}
                  <div className="rounded border border-[#202020] bg-[#080808] p-3.5">
                    <ExcerptContent text={inspectedEvidence.excerpt} />
                  </div>

                  {/* Citation Actions */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void handleCopy(
                          `cit-${inspectedEvidence.chunk_id}`,
                          buildFormattedCitation(inspectedEvidence)
                        )
                      }
                    >
                      {copiedId === `cit-${inspectedEvidence.chunk_id}` ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedId === `cit-${inspectedEvidence.chunk_id}`
                          ? "Copied"
                          : "Copy Citation"}
                      </span>
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleOpenSourceContext(inspectedEvidence)}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>{contextOpen ? "Hide Context" : "Source Context"}</span>
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenDocument(inspectedEvidence.document_id)}
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      <span>Open Document</span>
                    </Button>
                  </div>

                  {/* Real PostgreSQL Neighboring Chunks Context */}
                  {contextOpen && (
                    <div className="space-y-2.5 border-t border-[#202020] pt-3">
                      <p className="text-[12px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                        Source Context {contextDocName ? `· ${contextDocName}` : ""}
                      </p>
                      {isLoadingContext ? (
                        <div className="flex items-center gap-2 py-2 text-[13px] text-[#71717A]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Loading surrounding chunks...</span>
                        </div>
                      ) : contextChunks && contextChunks.length > 0 ? (
                        <div className="space-y-2">
                          {contextChunks.map((chunk) => {
                            const isTarget = chunk.chunk_index === inspectedEvidence.chunk_index;
                            return (
                              <div
                                key={chunk.id}
                                className={cn(
                                  "rounded border p-3 space-y-1",
                                  isTarget
                                    ? "border-[#F5F5F5] bg-[#171717]"
                                    : "border-[#202020] bg-[#0B0B0B]"
                                )}
                              >
                                <div className="flex items-center justify-between text-[12px] text-[#71717A]">
                                  <span className="font-mono text-[#F5F5F5]">
                                    Chunk #{chunk.chunk_index + 1}
                                    {isTarget ? " (Cited)" : ""}
                                  </span>
                                  <span>
                                    {chunk.page_number !== null
                                      ? `Page ${chunk.page_number}`
                                      : "No page #"}
                                  </span>
                                </div>
                                <p className="text-[13px] leading-relaxed text-[#D4D4D8] whitespace-pre-wrap">
                                  {chunk.content}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[13px] text-[#71717A]">
                          No surrounding chunks available for this document.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              citations.length === 0 && (
                <div className="rounded-md border border-[#292929] bg-[#111111] p-5 text-[14px] leading-relaxed text-[#A1A1AA]">
                  {emptyMessage}
                </div>
              )
            )}

            {/* Citations Used in Selected Answer */}
            {citations.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                  Citations in Selection ({citations.length})
                </p>

                <div className="space-y-2.5">
                  {citations.map((cit) => {
                    const isSelected = inspectedEvidence?.chunk_id === cit.chunk_id;
                    const evidencePayload: InspectedEvidence = {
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
                    };

                    return (
                      <div
                        key={cit.chunk_id}
                        className={cn(
                          "rounded-md border p-3.5 space-y-2.5 transition-colors",
                          isSelected
                            ? "border-[#F5F5F5] bg-[#171717]"
                            : "border-[#292929] bg-[#111111]"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge variant={isSelected ? "solid" : "default"}>
                            [Source {cit.source_index}]
                          </Badge>
                          <span className="text-[12px] text-[#A1A1AA]">
                            {formatVerificationLabel(
                              cit.verification_status,
                              cit.cited_in_answer
                            )}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <p className="break-words text-[14px] font-semibold text-[#F5F5F5]">
                            {cit.document_name}
                          </p>
                          <p className="text-[12px] text-[#71717A]">
                            {cit.page_number !== null
                              ? `Page ${cit.page_number}`
                              : "Page numbers unavailable"}
                            {cit.section_title ? ` · ${cit.section_title}` : ""} · Chunk #
                            {cit.chunk_index + 1}
                          </p>
                        </div>

                        <p className="line-clamp-3 text-[14px] leading-relaxed text-[#D4D4D8]">
                          {cit.excerpt}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void handleCopy(
                                `list-cit-${cit.chunk_id}`,
                                buildFormattedCitation(cit)
                              )
                            }
                          >
                            {copiedId === `list-cit-${cit.chunk_id}` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>Copy</span>
                          </Button>

                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onOpenDocument(cit.document_id)}
                            >
                              <span>Open Doc</span>
                            </Button>
                            <Button
                              size="sm"
                              variant={isSelected ? "default" : "outline"}
                              onClick={() => onSelectEvidence(evidencePayload)}
                            >
                              <span>{isSelected ? "Inspecting" : "Inspect"}</span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* ======================== TAB 2: FINDINGS ======================== */}
        {tab === "findings" && (
          <div className="space-y-4">
            {scopedFindings.length === 0 ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 text-[14px] leading-relaxed text-[#A1A1AA]">
                {selectedRun
                  ? selectedRun.status === "completed"
                    ? "No structured findings were extracted for this research run."
                    : "Findings unavailable because this research run failed or is still incomplete."
                  : emptyMessage}
              </div>
            ) : (
              <>
                {/* Category Filter Chips */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { value: "all", label: `All (${scopedFindings.length})` },
                      { value: "supporting", label: "Supporting" },
                      { value: "contradicting", label: "Contradicting" },
                      { value: "common_theme", label: "Theme" },
                      { value: "limitation", label: "Limitation" },
                      { value: "knowledge_gap", label: "Gap" },
                    ] as const
                  ).map((cat) => {
                    const count =
                      cat.value === "all"
                        ? scopedFindings.length
                        : scopedFindings.filter((f) => f.finding_type === cat.value).length;
                    if (cat.value !== "all" && count === 0) return null;
                    const active = categoryFilter === cat.value;
                    return (
                      <button
                        key={cat.value}
                        type="button"
                        onClick={() => setCategoryFilter(cat.value)}
                        className={cn(
                          "rounded border px-2.5 py-1 text-[12px] font-medium cursor-pointer transition-colors",
                          active
                            ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#080808]"
                            : "border-[#292929] bg-[#111111] text-[#A1A1AA] hover:text-[#F5F5F5]"
                        )}
                      >
                        {cat.label}
                        {cat.value !== "all" ? ` (${count})` : ""}
                      </button>
                    );
                  })}
                </div>

                {/* Source Comparisons from Cross-Document Synthesis */}
                {synthesis &&
                  (synthesis.contradictions.length > 0 ||
                    synthesis.terminology_differences.length > 0 ||
                    synthesis.repeated_themes.length > 0) && (
                    <div className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                        <GitCompare className="h-4 w-4 text-[#A1A1AA]" />
                        <span>Source Comparisons</span>
                      </div>

                      {synthesis.contradictions.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[12px] font-medium text-[#F5F5F5]">
                            Contradictions ({synthesis.contradictions.length})
                          </p>
                          <ul className="space-y-1 text-[13px] leading-relaxed text-[#D4D4D8]">
                            {synthesis.contradictions.map((c, idx) => (
                              <li key={idx}>• {c}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {synthesis.repeated_themes.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[12px] font-medium text-[#A1A1AA]">
                            Cross-Source Themes ({synthesis.repeated_themes.length})
                          </p>
                          <ul className="space-y-1 text-[13px] leading-relaxed text-[#A1A1AA]">
                            {synthesis.repeated_themes.slice(0, 3).map((t, idx) => (
                              <li key={idx}>• {t}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {synthesis.terminology_differences.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[12px] font-medium text-[#A1A1AA]">
                            Terminology Differences ({synthesis.terminology_differences.length})
                          </p>
                          <ul className="space-y-1 text-[13px] leading-relaxed text-[#A1A1AA]">
                            {synthesis.terminology_differences.slice(0, 2).map((d, idx) => (
                              <li key={idx}>• {d}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                {/* Finding Cards */}
                <div className="space-y-3">
                  {filteredFindings.map((finding) => {
                    const isExpanded = expandedFindingIds.includes(finding.id);
                    const isSelectedFinding = inspectedFinding?.id === finding.id;
                    const isSaving = savingFindingId === finding.id;

                    // Group linked evidence by source document + relationship for per-finding comparison
                    const sourceBreakdown = new Map<string, Set<string>>();
                    finding.evidence.forEach((ev) => {
                      const set = sourceBreakdown.get(ev.document_name) ?? new Set<string>();
                      set.add(ev.relationship);
                      sourceBreakdown.set(ev.document_name, set);
                    });

                    return (
                      <div
                        key={finding.id}
                        className={cn(
                          "rounded-md border bg-[#111111] p-4 space-y-3 transition-colors",
                          isSelectedFinding
                            ? "border-[#F5F5F5]"
                            : finding.finding_type === "contradicting"
                              ? "border-[#71717A] border-l-4 border-l-[#F5F5F5]"
                              : finding.finding_type === "knowledge_gap" ||
                                  finding.finding_type === "limitation"
                                ? "border-dashed border-[#71717A]"
                                : "border-[#292929]"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={
                                finding.finding_type === "supporting" ||
                                finding.finding_type === "contradicting"
                                  ? "solid"
                                  : "default"
                              }
                            >
                              {formatFindingType(finding.finding_type)}
                            </Badge>
                            {finding.confidence && (
                              <Badge variant="muted">strength: {finding.confidence}</Badge>
                            )}
                          </div>

                          <Button
                            size="sm"
                            variant={finding.is_saved ? "default" : "outline"}
                            disabled={isSaving}
                            onClick={() => void handleToggleSave(finding)}
                          >
                            <Bookmark className="h-3.5 w-3.5" />
                            <span>
                              {isSaving ? "Saving..." : finding.is_saved ? "Saved" : "Save"}
                            </span>
                          </Button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onSelectFinding(finding)}
                          className="block w-full text-left space-y-1.5 cursor-pointer"
                        >
                          <h3 className="text-[15px] font-semibold leading-snug text-[#F5F5F5] hover:underline">
                            {finding.claim}
                          </h3>
                          <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                            {finding.description}
                          </p>
                          {finding.explanation && (
                            <p className="text-[13px] leading-relaxed text-[#A1A1AA]">
                              {finding.explanation}
                            </p>
                          )}
                        </button>

                        {/* Source alignment summary across documents */}
                        {sourceBreakdown.size > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {Array.from(sourceBreakdown.entries()).map(([docName, rels]) => (
                              <span
                                key={docName}
                                className="rounded border border-[#202020] bg-[#171717] px-2 py-0.5 text-[12px] text-[#A1A1AA]"
                              >
                                {docName}: {Array.from(rels).join(", ")}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 border-t border-[#202020] pt-2.5">
                          <span className="text-[13px] text-[#71717A]">
                            {finding.evidence.length}{" "}
                            {finding.evidence.length === 1 ? "linked chunk" : "linked chunks"}
                          </span>

                          {finding.evidence.length > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleFindingExpanded(finding.id)}
                              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#F5F5F5] hover:underline cursor-pointer"
                            >
                              <span>
                                {isExpanded
                                  ? "Hide Evidence"
                                  : `Inspect Evidence (${finding.evidence.length})`}
                              </span>
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        {isExpanded && finding.evidence.length > 0 && (
                          <div className="space-y-2.5 border-t border-[#202020] pt-3">
                            {finding.evidence.map((ev) => (
                              <div
                                key={ev.id}
                                className="rounded border border-[#202020] bg-[#171717] p-3 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="truncate text-[13px] font-semibold text-[#F5F5F5]">
                                      {ev.document_name}
                                    </p>
                                    <p className="text-[12px] text-[#71717A]">
                                      {ev.page_number !== null
                                        ? `Page ${ev.page_number}`
                                        : "Page # unavailable"}
                                      {ev.section_title ? ` · ${ev.section_title}` : ""} · Chunk #
                                      {ev.chunk_index + 1}
                                    </p>
                                  </div>
                                  <Badge variant="default">{ev.relationship}</Badge>
                                </div>

                                <p className="line-clamp-3 text-[13px] leading-relaxed text-[#D4D4D8]">
                                  &ldquo;{ev.excerpt}&rdquo;
                                </p>

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    onSelectFinding(finding);
                                    onSelectEvidence({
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
                                      verification_status: "verified_finding_support",
                                    });
                                    setTab("evidence");
                                  }}
                                >
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                  <span>Inspect Chunk</span>
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* ======================== TAB 3: GAPS & PLAN ======================== */}
        {tab === "gaps" && (
          <div className="space-y-4">
            {!selectedRun ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 text-[14px] leading-relaxed text-[#A1A1AA]">
                {selectedAnswer
                  ? "Gap analysis was not performed for this General Corpus Q&A response. Execute a Project Research run to perform query decomposition and gap detection."
                  : emptyMessage}
              </div>
            ) : selectedRun.status !== "completed" ? (
              <div className="rounded-md border border-[#71717A] bg-[#111111] p-5 space-y-2.5">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F5F5F5]">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Research Run {selectedRun.status}</span>
                </div>
                <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                  {selectedRun.status === "failed"
                    ? selectedRun.result?.error ||
                      "Research run failed before gap analysis and query planning could complete."
                    : "Research run is currently incomplete — gap analysis is not available yet."}
                </p>
              </div>
            ) : (
              <>
                {/* 1. Identified Knowledge Gaps with Evidence Basis */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                    <AlertTriangle className="h-4 w-4 text-[#A1A1AA]" />
                    <span>Identified Knowledge Gaps</span>
                  </div>

                  {!synthesis ? (
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Gap analysis was not performed for this research run.
                    </p>
                  ) : gapFindings.length > 0 ? (
                    <div className="space-y-3">
                      {gapFindings.map((gap) => (
                        <div
                          key={gap.id}
                          className="rounded border border-dashed border-[#71717A] bg-[#171717] p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge variant="outline">
                              {formatFindingType(gap.finding_type)}
                            </Badge>
                            {gap.confidence && (
                              <Badge variant="muted">strength: {gap.confidence}</Badge>
                            )}
                          </div>
                          <p className="text-[14px] font-semibold leading-snug text-[#F5F5F5]">
                            {gap.claim}
                          </p>
                          <p className="text-[13px] leading-relaxed text-[#D4D4D8]">
                            {gap.description}
                          </p>
                          <div className="rounded border border-[#202020] bg-[#0B0B0B] p-2.5 text-[12px] leading-relaxed text-[#A1A1AA]">
                            <span className="font-medium text-[#F5F5F5]">Evidence basis: </span>
                            {gap.explanation ||
                              (gap.evidence.length === 0
                                ? "0 retrieved chunks contained direct evidence for this topic."
                                : `${gap.evidence.length} retrieved chunk(s) noted this boundary.`)}
                          </div>
                          {gap.evidence.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {gap.evidence.map((ev) => (
                                <button
                                  key={ev.id}
                                  type="button"
                                  onClick={() => {
                                    onSelectEvidence({
                                      document_id: ev.document_id,
                                      document_name: ev.document_name,
                                      chunk_id: ev.chunk_id,
                                      chunk_index: ev.chunk_index,
                                      page_number: ev.page_number,
                                      section_title: ev.section_title,
                                      excerpt: ev.excerpt,
                                      relevance_score: ev.relevance_score,
                                      relationship: ev.relationship,
                                      finding_claim: gap.claim,
                                      verification_status: "verified_finding_support",
                                    });
                                    setTab("evidence");
                                  }}
                                  className="rounded border border-[#292929] bg-[#111111] px-2 py-1 text-[12px] text-[#F5F5F5] hover:border-[#F5F5F5] cursor-pointer"
                                >
                                  {ev.document_name}
                                  {ev.page_number !== null ? ` p.${ev.page_number}` : ""}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-[14px] text-[#A1A1AA]">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#71717A]" />
                      <span>No knowledge gaps detected.</span>
                    </div>
                  )}
                </section>

                {/* 2. Unanswered Research Questions */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                    <HelpCircle className="h-4 w-4 text-[#A1A1AA]" />
                    <span>Unanswered Questions</span>
                  </div>

                  {!synthesis || !Array.isArray(synthesis.unresolved_questions) ? (
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      Gap analysis was not performed for this run.
                    </p>
                  ) : synthesis.unresolved_questions.length > 0 ? (
                    <ul className="space-y-2 text-[14px] leading-relaxed text-[#D4D4D8]">
                      {synthesis.unresolved_questions.map((question, idx) => (
                        <li
                          key={idx}
                          className="rounded border border-[#202020] bg-[#171717] px-3 py-2.5"
                        >
                          {question}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      No unresolved questions remained after cross-document synthesis.
                    </p>
                  )}
                </section>

                {/* 3. Query Planner & Launchable Follow-Up Investigations */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                      <ListChecks className="h-4 w-4 text-[#A1A1AA]" />
                      <span>Planner &amp; Follow-Ups</span>
                    </div>
                    {plan?.intent && <Badge variant="default">{plan.intent}</Badge>}
                  </div>

                  {plan && plan.subquestions.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                        Query Plan Subquestions
                      </p>
                      <ol className="space-y-2 text-[14px] leading-relaxed text-[#E4E4E7]">
                        {plan.subquestions.map((sq, idx) => (
                          <li
                            key={idx}
                            className="rounded border border-[#202020] bg-[#171717] px-3 py-2"
                          >
                            <span className="mr-1.5 font-mono text-[12px] text-[#71717A]">
                              {idx + 1}.
                            </span>
                            {sq.question}
                          </li>
                        ))}
                      </ol>
                      {selectedRun.retrieval_metadata && (
                        <p className="pt-1 font-mono text-[12px] text-[#71717A]">
                          Vec: {selectedRun.retrieval_metadata.vector_hits ?? 0} · FTS:{" "}
                          {selectedRun.retrieval_metadata.fts_hits ?? 0} · Unique:{" "}
                          {selectedRun.retrieval_metadata.unique_candidates ?? 0}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[14px] text-[#71717A]">
                      Query plan metadata unavailable.
                    </p>
                  )}

                  <Separator />

                  <div className="space-y-2">
                    <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                      Follow-Up Investigations ({relatedQuestions.length})
                    </p>
                    {relatedQuestions.length > 0 ? (
                      <div className="space-y-2">
                        {relatedQuestions.map((rq, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => onLaunchFollowUp(rq, selectedRun.project_id)}
                            className="flex w-full items-start justify-between gap-2.5 rounded border border-[#292929] bg-[#171717] px-3 py-2.5 text-left text-[14px] leading-snug text-[#E4E4E7] transition-colors hover:border-[#F5F5F5] hover:bg-[#202020] cursor-pointer"
                          >
                            <span>{rq}</span>
                            <Play className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F5F5F5]" />
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[14px] leading-relaxed text-[#71717A]">
                        No follow-up questions generated.
                      </p>
                    )}
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
