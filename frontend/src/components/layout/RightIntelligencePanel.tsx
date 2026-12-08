import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  FileText,
  HelpCircle,
  Layers,
  ListChecks,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn, formatFindingType, formatRelativeTime, formatSimilarityPercent } from "@/lib/utils";
import type {
  Citation,
  DocumentItem,
  InspectedEvidence,
  ProjectItem,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";
import type { AppRoute } from "@/components/layout/Sidebar";

interface RightIntelligencePanelProps {
  open: boolean;
  onToggleOpen: () => void;
  inspectedEvidence: InspectedEvidence | null;
  activeRun: ResearchRunItem | null;
  recentRuns: ResearchRunItem[];
  savedFindings: ResearchFindingItem[];
  documents: DocumentItem[];
  projects: ProjectItem[];
  onSelectEvidence: (evidence: InspectedEvidence) => void;
  onOpenRun: (run: ResearchRunItem) => void;
  onNavigate: (route: AppRoute) => void;
  onStartFollowUp?: (question: string, projectId: string) => void;
}

type InspectorTab = "evidence" | "findings" | "gaps";

function ExcerptContent({ text }: { text: string }) {
  const paragraphs = text.trim().split(/\n\n+/);
  return (
    <div className="space-y-3 text-[14px] leading-[1.65] text-[#E4E4E7]">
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
  inspectedEvidence,
  activeRun,
  recentRuns,
  savedFindings,
  documents,
  projects,
  onSelectEvidence,
  onOpenRun,
  onNavigate,
  onStartFollowUp,
}: RightIntelligencePanelProps) {
  const [tab, setTab] = useState<InspectorTab>("evidence");
  const [expandedExcerpt, setExpandedExcerpt] = useState(true);
  const [expandedFindingIds, setExpandedFindingIds] = useState<string[]>([]);
  const [copiedChunkId, setCopiedChunkId] = useState<string | null>(null);

  if (!open) {
    return (
      <div className="hidden xl:flex flex-col items-center border-l border-[#202020] bg-[#0B0B0B] px-2 py-3.5">
        <button
          type="button"
          onClick={onToggleOpen}
          title="Open Intelligence Panel"
          aria-label="Open Intelligence Panel"
          className="flex h-8 w-8 items-center justify-center rounded-md text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5] cursor-pointer"
        >
          <Layers className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const effectiveRun = activeRun ?? recentRuns.find((r) => r.status === "completed") ?? null;
  const isShowingFallbackRun = !activeRun && effectiveRun !== null;

  const activeCitations: Citation[] = effectiveRun?.result?.citations ?? [];
  const findings: ResearchFindingItem[] = activeRun
    ? activeRun.findings
    : savedFindings.length > 0
      ? savedFindings
      : effectiveRun?.findings ?? [];

  const synthesis = effectiveRun?.result?.cross_document_synthesis;
  const plan = effectiveRun?.retrieval_metadata?.plan;
  const relatedQuestions = effectiveRun?.result?.related_questions ?? [];
  const gapFindings = (effectiveRun?.findings ?? []).filter(
    (f) => f.finding_type === "knowledge_gap" || f.finding_type === "limitation"
  );
  const unresolvedQuestions = synthesis?.unresolved_questions ?? [];

  const matchedCitation = inspectedEvidence
    ? activeCitations.find((c) => c.chunk_id === inspectedEvidence.chunk_id)
    : undefined;

  const readyDocsCount = documents.filter((d) => d.status === "ready").length;

  const toggleFindingExpanded = (findingId: string) => {
    setExpandedFindingIds((prev) =>
      prev.includes(findingId) ? prev.filter((id) => id !== findingId) : [...prev, findingId]
    );
  };

  const handleCopyExcerpt = async (chunkId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedChunkId(chunkId);
      window.setTimeout(() => setCopiedChunkId(null), 1800);
    } catch {
      // Ignore clipboard failure in restricted contexts
    }
  };

  return (
    <aside className="flex h-full w-full sm:w-[360px] xl:w-[340px] 2xl:w-[380px] shrink-0 flex-col border-l border-[#202020] bg-[#0B0B0B]">
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#202020] px-4">
        <div className="flex items-center gap-2 min-w-0">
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

      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-[#202020] bg-[#0B0B0B] px-3 pt-2.5">
        {(
          [
            { id: "evidence", label: "Evidence" },
            { id: "findings", label: `Findings (${findings.length})` },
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

      {/* Panel Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* ======================== TAB 1: EVIDENCE ======================== */}
        {tab === "evidence" && (
          <>
            {inspectedEvidence ? (
              <div className="space-y-4">
                <div className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#F5F5F5]" />
                      <div className="min-w-0 space-y-1">
                        <p className="break-words text-[15px] font-semibold leading-snug text-[#F5F5F5]">
                          {inspectedEvidence.document_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="solid">
                            {inspectedEvidence.source_index !== undefined
                              ? `Source ${inspectedEvidence.source_index}`
                              : "Evidence Chunk"}
                          </Badge>
                          <Badge variant="default">
                            {formatSimilarityPercent(inspectedEvidence.relevance_score)} match
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>

                  <Separator />

                  <div className="grid grid-cols-2 gap-3 text-[13px]">
                    <div>
                      <span className="text-[12px] text-[#71717A]">Page Location</span>
                      <p className="mt-0.5 font-medium text-[#F5F5F5]">
                        {inspectedEvidence.page_number !== null
                          ? `Page ${inspectedEvidence.page_number}`
                          : "Page numbers unavailable"}
                      </p>
                    </div>
                    <div>
                      <span className="text-[12px] text-[#71717A]">Chunk Index</span>
                      <p className="mt-0.5 font-mono text-[#F5F5F5]">
                        Chunk #{inspectedEvidence.chunk_index + 1}
                      </p>
                    </div>

                    {inspectedEvidence.section_title && (
                      <div className="col-span-2">
                        <span className="text-[12px] text-[#71717A]">Section Heading</span>
                        <p className="mt-0.5 text-[14px] text-[#F5F5F5]">
                          {inspectedEvidence.section_title}
                        </p>
                      </div>
                    )}

                    {(matchedCitation?.rrf_score !== undefined ||
                      matchedCitation?.vector_score !== undefined ||
                      matchedCitation?.fts_score !== undefined) && (
                      <div className="col-span-2 rounded border border-[#202020] bg-[#171717] px-3 py-2">
                        <span className="text-[12px] text-[#71717A]">Retrieval Signals</span>
                        <div className="mt-1 flex flex-wrap gap-3 font-mono text-[12px] text-[#D4D4D8]">
                          {matchedCitation.vector_score !== undefined && (
                            <span>Vector: {matchedCitation.vector_score.toFixed(3)}</span>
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
                        <span className="text-[12px] text-[#71717A]">Claim Relationship</span>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <Badge variant="default">{inspectedEvidence.relationship}</Badge>
                          {inspectedEvidence.finding_claim && (
                            <span className="text-[13px] leading-snug text-[#A1A1AA]">
                              &ldquo;{inspectedEvidence.finding_claim}&rdquo;
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="col-span-2">
                      <span className="text-[12px] text-[#71717A]">Citation / Chunk ID</span>
                      <p className="mt-0.5 truncate font-mono text-[12px] text-[#A1A1AA]">
                        {inspectedEvidence.chunk_id}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 border-t border-[#202020] pt-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void handleCopyExcerpt(
                          inspectedEvidence.chunk_id,
                          inspectedEvidence.excerpt
                        )
                      }
                    >
                      {copiedChunkId === inspectedEvidence.chunk_id ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedChunkId === inspectedEvidence.chunk_id ? "Copied" : "Copy Excerpt"}
                      </span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate("documents")}
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      <span>Open Document</span>
                    </Button>
                  </div>
                </div>

                {/* Excerpt Viewer */}
                <div className="rounded-md border border-[#292929] bg-[#111111]">
                  <button
                    type="button"
                    onClick={() => setExpandedExcerpt((prev) => !prev)}
                    className="flex w-full items-center justify-between px-4 py-3 text-[14px] font-semibold text-[#F5F5F5] hover:bg-[#171717] cursor-pointer"
                  >
                    <span>Verified Source Excerpt</span>
                    <ChevronRight
                      className={cn(
                        "h-4 w-4 text-[#71717A] transition-transform",
                        expandedExcerpt && "rotate-90"
                      )}
                    />
                  </button>
                  {expandedExcerpt && (
                    <div className="border-t border-[#202020] p-4">
                      <ExcerptContent text={inspectedEvidence.excerpt} />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-4">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
                  <div className="space-y-1.5">
                    <h3 className="text-[15px] font-semibold text-[#F5F5F5]">
                      Source Evidence Inspector
                    </h3>
                    <p className="text-[14px] leading-relaxed text-[#A1A1AA]">
                      Select any inline citation <span className="font-mono text-[#F5F5F5]">[Source N]</span>,
                      saved finding source, or retrieved passage below to audit page provenance and
                      full chunk text.
                    </p>
                  </div>
                </div>

                <div className="rounded border border-[#202020] bg-[#171717] p-3.5 space-y-2 text-[13px] text-[#A1A1AA]">
                  <p className="font-medium text-[#F5F5F5]">Workspace Coverage</p>
                  <p>
                    {readyDocsCount} indexed {readyDocsCount === 1 ? "document" : "documents"} ·{" "}
                    {projects.length} {projects.length === 1 ? "project" : "projects"} ·{" "}
                    {savedFindings.length} saved findings
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => onNavigate("research")}>
                    <Search className="h-3.5 w-3.5" />
                    <span>Open Research Session</span>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onNavigate("documents")}>
                    <FileText className="h-3.5 w-3.5" />
                    <span>All Documents</span>
                  </Button>
                </div>
              </div>
            )}

            {/* Retrieved Citations List */}
            {activeCitations.length > 0 && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                    {isShowingFallbackRun ? "Latest Run Evidence" : "Retrieved Evidence"} (
                    {activeCitations.length})
                  </p>
                  {isShowingFallbackRun && effectiveRun && (
                    <button
                      type="button"
                      onClick={() => onOpenRun(effectiveRun)}
                      className="text-[12px] text-[#A1A1AA] underline hover:text-[#F5F5F5] cursor-pointer"
                    >
                      Open Run
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {activeCitations.map((cit) => {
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
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant={isSelected ? "solid" : "default"}>
                            [Source {cit.source_index}]
                          </Badge>
                          <span className="font-mono text-[12px] text-[#A1A1AA]">
                            {formatSimilarityPercent(cit.similarity)} match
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

                        <div className="flex justify-end pt-1">
                          <Button
                            size="sm"
                            variant={isSelected ? "default" : "outline"}
                            onClick={() => onSelectEvidence(evidencePayload)}
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            <span>{isSelected ? "Inspecting Source" : "Inspect Source"}</span>
                          </Button>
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
          <div className="space-y-3.5">
            {findings.length === 0 ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <Bookmark className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
                  <div className="space-y-1.5">
                    <h3 className="text-[15px] font-semibold text-[#F5F5F5]">
                      Structured Findings Synthesis
                    </h3>
                    <p className="text-[14px] leading-relaxed text-[#A1A1AA]">
                      Run a research query in any project to extract supporting claims,
                      contradictions, cross-document themes, limitations, and knowledge gaps with
                      chunk-level evidence links.
                    </p>
                  </div>
                </div>
                <Button size="sm" onClick={() => onNavigate("research")}>
                  <Search className="h-3.5 w-3.5" />
                  <span>Start Research Session</span>
                </Button>
              </div>
            ) : (
              <>
                {!activeRun && savedFindings.length > 0 && (
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                    Saved Workspace Findings ({findings.length})
                  </p>
                )}

                {findings.map((finding) => {
                  const isExpanded = expandedFindingIds.includes(finding.id);
                  const sourceCount = new Set(finding.evidence.map((e) => e.document_id)).size;

                  return (
                    <div
                      key={finding.id}
                      className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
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
                        <Badge variant="muted">confidence: {finding.confidence}</Badge>
                      </div>

                      <div className="space-y-1.5">
                        <h3 className="text-[15px] font-semibold leading-snug text-[#F5F5F5]">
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
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#202020] pt-2.5">
                        <span className="text-[13px] text-[#71717A]">
                          {finding.evidence.length}{" "}
                          {finding.evidence.length === 1 ? "chunk" : "chunks"} · {sourceCount}{" "}
                          {sourceCount === 1 ? "source" : "sources"}
                        </span>

                        {finding.evidence.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleFindingExpanded(finding.id)}
                            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#F5F5F5] hover:underline cursor-pointer"
                          >
                            <span>
                              {isExpanded ? "Hide Evidence" : `Evidence (${finding.evidence.length})`}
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

                              <p className="line-clamp-3 text-[13px] leading-relaxed text-[#A1A1AA]">
                                &ldquo;{ev.excerpt}&rdquo;
                              </p>

                              <Button
                                size="sm"
                                variant="outline"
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
                                    finding_claim: finding.claim,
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
              </>
            )}
          </div>
        )}

        {/* ======================== TAB 3: GAPS & PLAN ======================== */}
        {tab === "gaps" && (
          <div className="space-y-4">
            {!effectiveRun ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <Compass className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
                  <div className="space-y-1.5">
                    <h3 className="text-[15px] font-semibold text-[#F5F5F5]">
                      Gaps, Query Plan &amp; Follow-Ups
                    </h3>
                    <p className="text-[14px] leading-relaxed text-[#A1A1AA]">
                      Execute a research query to inspect decomposed subquestions, unanswered
                      questions across the corpus, identified knowledge gaps, and recommended
                      follow-up prompts.
                    </p>
                  </div>
                </div>
                <Button size="sm" onClick={() => onNavigate("research")}>
                  <Search className="h-3.5 w-3.5" />
                  <span>Run Project Research</span>
                </Button>
              </div>
            ) : (
              <>
                {isShowingFallbackRun && (
                  <div className="flex items-center justify-between gap-2 rounded border border-[#202020] bg-[#171717] px-3 py-2 text-[12px] text-[#A1A1AA]">
                    <span className="truncate">
                      Latest run ({formatRelativeTime(effectiveRun.created_at)})
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenRun(effectiveRun)}
                      className="shrink-0 font-medium text-[#F5F5F5] underline cursor-pointer"
                    >
                      Open
                    </button>
                  </div>
                )}

                {/* 1. Identified Knowledge Gaps */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                    <AlertTriangle className="h-4 w-4 text-[#A1A1AA]" />
                    <span>Identified Knowledge Gaps</span>
                  </div>

                  {gapFindings.length > 0 ? (
                    <div className="space-y-2.5">
                      {gapFindings.map((gap) => (
                        <div
                          key={gap.id}
                          className="rounded border border-[#202020] bg-[#171717] p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Badge variant="outline">
                              {formatFindingType(gap.finding_type)}
                            </Badge>
                            <Badge variant="muted">{gap.confidence}</Badge>
                          </div>
                          <p className="text-[14px] font-medium leading-snug text-[#F5F5F5]">
                            {gap.claim}
                          </p>
                          <p className="text-[13px] leading-relaxed text-[#A1A1AA]">
                            {gap.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : effectiveRun.result?.report?.knowledge_gaps &&
                    effectiveRun.result.report.knowledge_gaps.length > 0 ? (
                    <ul className="space-y-2 text-[14px] leading-relaxed text-[#D4D4D8]">
                      {effectiveRun.result.report.knowledge_gaps.map((g, idx) => (
                        <li key={idx}>• {g}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[14px] leading-relaxed text-[#71717A]">
                      No explicit knowledge gaps were flagged as findings in this run.
                    </p>
                  )}
                </section>

                {/* 2. Unanswered Research Questions */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                    <HelpCircle className="h-4 w-4 text-[#A1A1AA]" />
                    <span>Unanswered Research Questions</span>
                  </div>

                  {unresolvedQuestions.length > 0 ? (
                    <ul className="space-y-2 text-[14px] leading-relaxed text-[#D4D4D8]">
                      {unresolvedQuestions.map((question, idx) => (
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

                {/* 3. Query Plan & Planned Follow-Up Queries */}
                <section className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                      <ListChecks className="h-4 w-4 text-[#A1A1AA]" />
                      <span>Query Plan &amp; Follow-Ups</span>
                    </div>
                    {plan?.intent && <Badge variant="default">{plan.intent}</Badge>}
                  </div>

                  {plan && plan.subquestions.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                        Subquestion Decomposition
                      </p>
                      <ol className="space-y-2 text-[14px] leading-relaxed text-[#E4E4E7]">
                        {plan.subquestions.map((sq, idx) => (
                          <li
                            key={idx}
                            className="rounded border border-[#202020] bg-[#171717] px-3 py-2"
                          >
                            <span className="font-mono text-[12px] text-[#71717A] mr-1.5">
                              {idx + 1}.
                            </span>
                            {sq.question}
                          </li>
                        ))}
                      </ol>
                      {effectiveRun.retrieval_metadata && (
                        <p className="pt-1 font-mono text-[12px] text-[#71717A]">
                          Vec: {effectiveRun.retrieval_metadata.vector_hits ?? 0} · FTS:{" "}
                          {effectiveRun.retrieval_metadata.fts_hits ?? 0} · Unique:{" "}
                          {effectiveRun.retrieval_metadata.unique_candidates ?? 0}
                        </p>
                      )}
                    </div>
                  )}

                  <Separator />

                  <div className="space-y-2">
                    <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                      Planned Follow-Up Investigations ({relatedQuestions.length})
                    </p>
                    {relatedQuestions.length > 0 ? (
                      <div className="space-y-2">
                        {relatedQuestions.map((rq, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              if (onStartFollowUp) {
                                onStartFollowUp(rq, effectiveRun.project_id);
                              } else {
                                onOpenRun(effectiveRun);
                              }
                            }}
                            className="flex w-full items-start justify-between gap-2 rounded border border-[#292929] bg-[#171717] px-3 py-2.5 text-left text-[14px] leading-snug text-[#E4E4E7] hover:border-[#F5F5F5] hover:bg-[#202020] cursor-pointer"
                          >
                            <span>{rq}</span>
                            <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[14px] leading-relaxed text-[#71717A]">
                        No planned follow-up questions generated for this run.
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
