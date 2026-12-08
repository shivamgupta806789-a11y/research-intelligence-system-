import { useEffect, useState } from "react";
import { ArrowLeft, Copy, Download, FileText, Loader2, RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ResearchBrief } from "@/types/api";

interface ResearchBriefViewProps {
  runId: string;
  onBack: () => void;
  onToast: (title: string, variant?: "default" | "error") => void;
}

export function ResearchBriefView({ runId, onBack, onToast }: ResearchBriefViewProps) {
  const [brief, setBrief] = useState<ResearchBrief | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRegenerating, setIsRegenerating] = useState(false);

  const loadBrief = async (regenerate: boolean) => {
    if (regenerate) setIsRegenerating(true);
    else setIsLoading(true);
    try {
      const res = await api.generateReport(runId, regenerate);
      setBrief(res.report);
      if (regenerate) onToast("Research brief regenerated.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to load research brief.", "error");
    } finally {
      setIsLoading(false);
      setIsRegenerating(false);
    }
  };

  useEffect(() => {
    void loadBrief(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const handleCopyMarkdown = async () => {
    try {
      const md = await api.fetchReportMarkdownText(runId);
      await navigator.clipboard.writeText(md);
      onToast("Research brief copied to clipboard as Markdown.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to copy report.", "error");
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-[14px] text-[#71717A]">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin" />
        <span>Generating 12-section Research Brief...</span>
      </div>
    );
  }

  if (!brief) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[14px] text-[#71717A]">
        <p>Unable to load research brief.</p>
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-7 sm:px-8 lg:px-10">
      <div className="w-full space-y-6">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#202020] pb-4">
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              disabled={isRegenerating}
              onClick={() => void loadBrief(true)}
            >
              <RefreshCw className={`h-4 w-4 ${isRegenerating ? "animate-spin" : ""}`} />
              <span>{isRegenerating ? "Regenerating..." : "Regenerate"}</span>
            </Button>

            <Button variant="outline" onClick={() => void handleCopyMarkdown()}>
              <Copy className="h-4 w-4" />
              <span>Copy Markdown</span>
            </Button>

            <Button variant="outline" asChild>
              <a href={api.getReportMarkdownUrl(runId)} download>
                <Download className="h-4 w-4" />
                <span>Export MD</span>
              </a>
            </Button>

            <Button asChild>
              <a href={api.getReportPdfUrl(runId)} download>
                <FileText className="h-4 w-4" />
                <span>Export PDF</span>
              </a>
            </Button>
          </div>
        </div>

        {/* 12-Section Research Brief */}
        <article className="space-y-6 rounded-md border border-[#292929] bg-[#111111] p-6 sm:p-8 lg:p-10">
          <header className="border-b border-[#202020] pb-5 space-y-2">
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Research Brief
            </p>
            <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-[#F5F5F5]">
              {brief.title}
            </h1>
            <p className="text-[13px] font-mono text-[#71717A]">
              Generated: {new Date(brief.generated_at).toLocaleString()}
            </p>
          </header>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              1. Research Title &amp; 2. Research Question
            </h2>
            <p className="text-[15px] leading-[1.7] text-[#D4D4D8]">{brief.research_question}</p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              3. Executive Summary
            </h2>
            <p className="whitespace-pre-wrap text-[15px] leading-[1.7] text-[#D4D4D8]">
              {brief.executive_summary}
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              4. Background and Context
            </h2>
            <p className="whitespace-pre-wrap text-[15px] leading-[1.7] text-[#A1A1AA]">
              {brief.background_and_context}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              5. Key Findings ({brief.key_findings.length})
            </h2>
            {brief.key_findings.length === 0 ? (
              <p className="text-[14px] text-[#71717A]">No structured findings recorded.</p>
            ) : (
              <div className="space-y-3">
                {brief.key_findings.map((f, idx) => (
                  <div
                    key={idx}
                    className="rounded border border-[#202020] bg-[#171717] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default">{f.finding_type.replace("_", " ")}</Badge>
                      <Badge variant="muted">confidence: {f.confidence}</Badge>
                      {f.citations && (
                        <span className="font-mono text-[12px] text-[#F5F5F5]">
                          {f.citations}
                        </span>
                      )}
                    </div>
                    <p className="text-[16px] font-semibold text-[#F5F5F5]">{f.claim}</p>
                    <p className="text-[14px] leading-relaxed text-[#D4D4D8]">{f.description}</p>
                    <p className="text-[13px] text-[#A1A1AA]">{f.explanation}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              6. Cross-Document Comparison
            </h2>
            <p className="whitespace-pre-wrap text-[15px] leading-[1.7] text-[#D4D4D8]">
              {brief.cross_document_comparison}
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              7. Supporting Evidence ({brief.supporting_evidence.length})
            </h2>
            {brief.supporting_evidence.length === 0 ? (
              <p className="text-[14px] text-[#71717A]">No supporting evidence recorded.</p>
            ) : (
              <ul className="space-y-2.5">
                {brief.supporting_evidence.map((ev, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-[#202020] bg-[#171717] p-4 text-[14px] space-y-1.5"
                  >
                    <p className="font-medium text-[#F5F5F5]">
                      [{ev.ref_number}] {ev.location}
                    </p>
                    <p className="leading-relaxed text-[#A1A1AA]">"{ev.excerpt}"</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              8. Contradicting Evidence ({brief.contradicting_evidence.length})
            </h2>
            {brief.contradicting_evidence.length === 0 ? (
              <p className="text-[14px] text-[#71717A]">No direct contradicting evidence identified.</p>
            ) : (
              <ul className="space-y-2.5">
                {brief.contradicting_evidence.map((ev, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-[#202020] bg-[#171717] p-4 text-[14px] space-y-1.5"
                  >
                    <p className="font-medium text-[#F5F5F5]">
                      [{ev.ref_number}] {ev.location}
                    </p>
                    <p className="leading-relaxed text-[#A1A1AA]">"{ev.excerpt}"</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid gap-5 md:grid-cols-2">
            <section className="space-y-2">
              <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                9. Limitations
              </h2>
              <ul className="space-y-1.5 text-[14px] leading-relaxed text-[#A1A1AA]">
                {brief.limitations.map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
                10. Knowledge Gaps
              </h2>
              <ul className="space-y-1.5 text-[14px] leading-relaxed text-[#A1A1AA]">
                {brief.knowledge_gaps.map((item, idx) => (
                  <li key={idx}>• {item}</li>
                ))}
              </ul>
            </section>
          </div>

          <section className="space-y-2">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              11. Conclusion
            </h2>
            <p className="whitespace-pre-wrap text-[15px] leading-[1.7] text-[#D4D4D8]">
              {brief.conclusion}
            </p>
          </section>

          <section className="space-y-3 border-t border-[#202020] pt-5">
            <h2 className="text-[15px] font-semibold uppercase tracking-wider text-[#F5F5F5]">
              12. References ({brief.references.length})
            </h2>
            {brief.references.length === 0 ? (
              <p className="text-[14px] text-[#71717A]">No references recorded.</p>
            ) : (
              <ol className="space-y-1.5 text-[13px] leading-relaxed text-[#A1A1AA]">
                {brief.references.map((ref) => (
                  <li key={ref.ref_number}>
                    {ref.ref_number}. {ref.document_name} ·{" "}
                    {ref.page_number !== null
                      ? `p. ${ref.page_number}`
                      : "Page numbers unavailable"}
                    {ref.section_title ? ` · Section: ${ref.section_title}` : ""} · Chunk #
                    {ref.chunk_index + 1}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </article>
      </div>
    </div>
  );
}
