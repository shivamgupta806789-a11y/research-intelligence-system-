import { useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { API_BASE_URL, api } from "@/lib/api";
import type { GenerationHealthResponse, HealthResponse } from "@/types/api";

interface SettingsViewProps {
  health: HealthResponse | null;
  isCheckingHealth: boolean;
  onRefreshHealth: () => Promise<void>;
}

export function SettingsView({
  health,
  isCheckingHealth,
  onRefreshHealth,
}: SettingsViewProps) {
  const [genHealth, setGenHealth] = useState<GenerationHealthResponse | null>(null);
  const [isTestingGeneration, setIsTestingGeneration] = useState(false);

  const handleTestGeneration = async () => {
    setIsTestingGeneration(true);
    try {
      const res = await api.getGenerationHealth();
      setGenHealth(res);
    } catch {
      setGenHealth({
        effective_status: "unavailable",
        primary_model: "unknown",
        fallback_model: null,
        embedding_model: "gemini-embedding-001",
        embedding_dimensions: 768,
        primary: null,
        fallback: null,
        detail: "Unable to reach /api/health/generation endpoint.",
      });
    } finally {
      setIsTestingGeneration(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full space-y-7">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#202020] pb-6">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              System Configuration
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              Settings &amp; Diagnostics
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              disabled={isTestingGeneration}
              onClick={() => void handleTestGeneration()}
            >
              <Sparkles className={`h-4 w-4 ${isTestingGeneration ? "animate-pulse" : ""}`} />
              <span>{isTestingGeneration ? "Testing Models..." : "Test Generation Models"}</span>
            </Button>
            <Button
              variant="outline"
              disabled={isCheckingHealth}
              onClick={() => void onRefreshHealth()}
            >
              <RefreshCw className={`h-4 w-4 ${isCheckingHealth ? "animate-spin" : ""}`} />
              <span>{isCheckingHealth ? "Checking..." : "Refresh Health"}</span>
            </Button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-3.5 text-[14px]">
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
              Backend &amp; Vector Database
            </h2>
            <Separator />
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[#A1A1AA]">API Base URL</span>
              <span className="font-mono text-[13px] text-[#F5F5F5]">{API_BASE_URL}</span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[#A1A1AA]">API Status</span>
              <span className="font-medium text-[#F5F5F5]">
                {health ? (health.status === "ok" ? "Connected" : "Degraded") : "Unreachable"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[#A1A1AA]">Supabase PostgreSQL</span>
              <span className="font-mono text-[13px] text-[#F5F5F5]">
                {health?.database ?? "unknown"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[#A1A1AA]">pgvector Extension</span>
              <span className="font-mono text-[13px] text-[#F5F5F5]">
                {health?.pgvector ? "enabled (vector 768)" : "disabled"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[#A1A1AA]">Database Latency</span>
              <span className="font-mono text-[13px] text-[#F5F5F5]">
                {health?.latency_ms !== null && health?.latency_ms !== undefined
                  ? `${health.latency_ms} ms`
                  : "—"}
              </span>
            </div>
          </section>

          <section className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-3.5 text-[14px]">
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
              Retrieval &amp; Ingestion Architecture
            </h2>
            <Separator />
            <p className="leading-relaxed text-[#A1A1AA]">
              Supported file ingestion: PDF (PyMuPDF coordinate-aware page extraction), DOCX
              (heading/section hierarchy without fabricated page numbers), and TXT up to 10 MB.
            </p>
            <p className="leading-relaxed text-[#A1A1AA]">
              Hybrid retrieval combines 768-dimensional{" "}
              <span className="font-mono text-[#F5F5F5]">gemini-embedding-001</span> cosine
              similarity (<span className="font-mono text-[#F5F5F5]">pgvector</span> HNSW) with
              PostgreSQL <span className="font-mono text-[#F5F5F5]">tsvector</span> full-text
              search via Reciprocal Rank Fusion (RRF), enforced per research project collection.
            </p>
          </section>
        </div>

        {/* Live Generation Diagnostics */}
        {genHealth && (
          <section className="rounded-md border border-[#292929] bg-[#111111] p-6 space-y-4 text-[14px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
                Gemini Generation Diagnostics
              </h2>
              <Badge variant={genHealth.effective_status === "ok" ? "solid" : "outline"}>
                {genHealth.effective_status.toUpperCase()}
              </Badge>
            </div>

            {genHealth.detail && (
              <p className="text-[14px] text-[#D4D4D8]">{genHealth.detail}</p>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              {genHealth.primary && (
                <div className="rounded-md border border-[#202020] bg-[#171717] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[14px] font-semibold text-[#F5F5F5]">
                      Primary: {genHealth.primary.model}
                    </span>
                    <Badge variant={genHealth.primary.available ? "solid" : "outline"}>
                      {genHealth.primary.available ? "Available" : "Unavailable"}
                    </Badge>
                  </div>
                  <p className="font-mono text-[12px] text-[#71717A]">
                    Latency: {genHealth.primary.latency_ms} ms · Retries:{" "}
                    {genHealth.primary.retry_count}
                    {genHealth.primary.error_category
                      ? ` · Category: ${genHealth.primary.error_category}`
                      : ""}
                  </p>
                  <p className="text-[13px] text-[#A1A1AA]">{genHealth.primary.detail}</p>
                </div>
              )}

              {genHealth.fallback && (
                <div className="rounded-md border border-[#202020] bg-[#171717] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[14px] font-semibold text-[#F5F5F5]">
                      Fallback: {genHealth.fallback.model}
                    </span>
                    <Badge variant={genHealth.fallback.available ? "solid" : "outline"}>
                      {genHealth.fallback.available ? "Available" : "Unavailable"}
                    </Badge>
                  </div>
                  <p className="font-mono text-[12px] text-[#71717A]">
                    Latency: {genHealth.fallback.latency_ms} ms · Retries:{" "}
                    {genHealth.fallback.retry_count}
                    {genHealth.fallback.error_category
                      ? ` · Category: ${genHealth.fallback.error_category}`
                      : ""}
                  </p>
                  <p className="text-[13px] text-[#A1A1AA]">{genHealth.fallback.detail}</p>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
