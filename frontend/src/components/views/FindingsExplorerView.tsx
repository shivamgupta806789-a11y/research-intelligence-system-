import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompare,
  HelpCircle,
  Layers,
  Search,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn, formatFindingType } from "@/lib/utils";
import type {
  FindingType,
  InspectedEvidence,
  ProjectItem,
  ResearchFindingItem,
} from "@/types/api";

interface FindingsExplorerViewProps {
  projects: ProjectItem[];
  onInspectEvidence: (ev: InspectedEvidence) => void;
  onRefreshGlobal: () => Promise<void>;
  onToast: (title: string, variant?: "default" | "error") => void;
  onStartResearch: () => void;
}

const FINDING_TYPES: Array<{ value: "all" | FindingType; label: string }> = [
  { value: "all", label: "All Types" },
  { value: "supporting", label: "Supporting" },
  { value: "contradicting", label: "Contradicting" },
  { value: "common_theme", label: "Common Theme" },
  { value: "limitation", label: "Limitation" },
  { value: "knowledge_gap", label: "Knowledge Gap" },
];

function getFindingIcon(type: FindingType) {
  switch (type) {
    case "contradicting":
      return GitCompare;
    case "knowledge_gap":
      return HelpCircle;
    case "limitation":
      return AlertTriangle;
    case "supporting":
      return CheckCircle2;
    default:
      return Layers;
  }
}

export function FindingsExplorerView({
  projects,
  onInspectEvidence,
  onRefreshGlobal,
  onToast,
  onStartResearch,
}: FindingsExplorerViewProps) {
  const [findings, setFindings] = useState<ResearchFindingItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<"all" | FindingType>("all");
  const [savedOnly, setSavedOnly] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);

  const projectNames = useMemo(() => {
    const m = new Map<string, string>();
    projects.forEach((p) => m.set(p.id, p.name));
    return m;
  }, [projects]);

  useEffect(() => {
    setIsLoading(true);
    void api
      .listFindings({
        project_id: projectFilter || undefined,
        finding_type: typeFilter !== "all" ? typeFilter : undefined,
        saved_only: savedOnly,
      })
      .then((res) => setFindings(res.findings))
      .catch((err) =>
        onToast(err instanceof Error ? err.message : "Failed to load findings.", "error")
      )
      .finally(() => setIsLoading(false));
  }, [projectFilter, typeFilter, savedOnly, onToast]);

  const filteredFindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return findings;
    return findings.filter((f) => {
      const inText =
        f.claim.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        f.explanation.toLowerCase().includes(q);
      const inDocs = f.evidence.some((e) => e.document_name.toLowerCase().includes(q));
      return inText || inDocs;
    });
  }, [findings, searchQuery]);

  const handleToggleSaved = async (finding: ResearchFindingItem) => {
    try {
      const updated = await api.setFindingSaved(finding.id, !finding.is_saved);
      setFindings((prev) =>
        savedOnly && !updated.is_saved
          ? prev.filter((f) => f.id !== finding.id)
          : prev.map((f) => (f.id === finding.id ? updated : f))
      );
      await onRefreshGlobal();
      onToast(updated.is_saved ? "Finding saved." : "Removed from saved findings.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save finding.", "error");
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full space-y-7">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#202020] pb-6">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Evidence Synthesis
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              Findings Explorer ({filteredFindings.length})
            </h1>
          </div>

          <Button onClick={onStartResearch}>
            <Search className="h-4 w-4" />
            <span>New Research</span>
          </Button>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#71717A]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search claims, descriptions, sources..."
              className="h-10 w-full rounded-md border border-[#292929] bg-[#111111] pl-9 pr-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter findings by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
          >
            <option value="">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter findings by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
          >
            {FINDING_TYPES.map((ft) => (
              <option key={ft.value} value={ft.value}>
                {ft.label}
              </option>
            ))}
          </select>

          <Button
            variant={savedOnly ? "default" : "outline"}
            onClick={() => setSavedOnly((prev) => !prev)}
          >
            <Bookmark className="h-4 w-4" />
            <span>{savedOnly ? "Saved Only" : "Show Saved Only"}</span>
          </Button>
        </div>

        {isLoading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-3"
              >
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        ) : filteredFindings.length === 0 ? (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-10 text-center space-y-3">
            <Bookmark className="mx-auto h-7 w-7 text-[#71717A]" />
            <p className="text-[16px] font-medium text-[#F5F5F5]">
              No findings match your current filters
            </p>
            <p className="text-[14px] text-[#71717A]">
              Run project research queries to extract supporting claims, contradictions, limitations,
              and knowledge gaps with verifiable source citations.
            </p>
            <Button variant="outline" onClick={onStartResearch}>
              Open Research Session
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredFindings.map((finding) => {
              const Icon = getFindingIcon(finding.finding_type);
              const isExpanded = expandedIds.includes(finding.id);
              const uniqueSources = new Set(finding.evidence.map((e) => e.document_id)).size;

              return (
                <div
                  key={finding.id}
                  className={cn(
                    "rounded-md border bg-[#111111] p-6 space-y-3.5",
                    finding.finding_type === "contradicting"
                      ? "border-[#71717A] border-l-4 border-l-[#F5F5F5]"
                      : finding.finding_type === "knowledge_gap" ||
                          finding.finding_type === "limitation"
                        ? "border-dashed border-[#71717A]"
                        : "border-[#292929]"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          finding.finding_type === "contradicting" ||
                          finding.finding_type === "supporting"
                            ? "solid"
                            : "outline"
                        }
                      >
                        <Icon className="mr-1.5 h-3.5 w-3.5" />
                        {formatFindingType(finding.finding_type)}
                      </Badge>
                      <Badge variant="default">confidence: {finding.confidence}</Badge>
                      <Badge variant="muted">
                        {projectNames.get(finding.project_id) || "Project"}
                      </Badge>
                    </div>

                    <Button
                      variant={finding.is_saved ? "default" : "outline"}
                      size="sm"
                      onClick={() => void handleToggleSaved(finding)}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      <span>{finding.is_saved ? "Saved" : "Save Finding"}</span>
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <h2 className="text-[17px] font-semibold leading-snug text-[#F5F5F5]">
                      {finding.claim}
                    </h2>
                    <p className="text-[15px] leading-relaxed text-[#D4D4D8]">
                      {finding.description}
                    </p>
                    {finding.explanation && (
                      <p className="text-[14px] leading-relaxed text-[#A1A1AA]">
                        {finding.explanation}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#202020] pt-3.5">
                    <span className="text-[13px] text-[#71717A]">
                      {finding.evidence.length}{" "}
                      {finding.evidence.length === 1 ? "supporting chunk" : "supporting chunks"}{" "}
                      across {uniqueSources} {uniqueSources === 1 ? "source" : "sources"}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {finding.evidence.length > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => toggleExpanded(finding.id)}
                        >
                          <span>
                            {isExpanded
                              ? "Hide Evidence"
                              : `Expand Evidence (${finding.evidence.length})`}
                          </span>
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}

                      {finding.evidence[0] && (
                        <Button
                          size="sm"
                          onClick={() =>
                            onInspectEvidence({
                              document_id: finding.evidence[0].document_id,
                              document_name: finding.evidence[0].document_name,
                              chunk_id: finding.evidence[0].chunk_id,
                              chunk_index: finding.evidence[0].chunk_index,
                              page_number: finding.evidence[0].page_number,
                              section_title: finding.evidence[0].section_title,
                              excerpt: finding.evidence[0].excerpt,
                              relevance_score: finding.evidence[0].relevance_score,
                              relationship: finding.evidence[0].relationship,
                              finding_claim: finding.claim,
                            })
                          }
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          <span>Inspect Source</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {isExpanded && finding.evidence.length > 0 && (
                    <div className="grid gap-3 border-t border-[#202020] pt-3.5 md:grid-cols-2">
                      {finding.evidence.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-md border border-[#202020] bg-[#171717] p-4 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-[14px] font-semibold text-[#F5F5F5]">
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

                          <p className="text-[14px] leading-relaxed text-[#D4D4D8]">
                            &ldquo;{ev.excerpt}&rdquo;
                          </p>

                          <Button
                            variant="outline"
                            size="sm"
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
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            <span>Inspect in Panel</span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
