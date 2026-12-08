import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Eye,
  FileText,
  FileUp,
  FolderPlus,
  LayoutGrid,
  LayoutList,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatBytes, formatRelativeTime } from "@/lib/utils";
import type { DocumentItem, ProjectItem } from "@/types/api";

interface DocumentLibraryViewProps {
  documents: DocumentItem[];
  projects: ProjectItem[];
  isLoading: boolean;
  isUploading: boolean;
  uploadingFilename: string | null;
  uploadingSizeBytes: number | null;
  retryingId: string | null;
  deletingId: string | null;
  onUpload: (file: File) => Promise<void>;
  onRetry: (documentId: string) => Promise<void>;
  onReplaceFailed: (failedDocumentId: string, file: File) => Promise<void>;
  onDelete: (documentId: string) => Promise<void>;
  onBulkDelete: (documentIds: string[]) => Promise<void>;
  onAttachToProject: (projectId: string, documentIds: string[]) => Promise<void>;
  onQueryCorpus: () => void;
  focusedDocumentId?: string | null;
  onClearFocusedDocument?: () => void;
}

type DocSortOrder = "newest" | "name" | "chunks" | "size";

export function DocumentLibraryView({
  documents,
  projects,
  isLoading,
  isUploading,
  uploadingFilename,
  uploadingSizeBytes,
  retryingId,
  deletingId,
  onUpload,
  onRetry,
  onReplaceFailed,
  onDelete,
  onBulkDelete,
  onAttachToProject,
  onQueryCorpus,
  focusedDocumentId,
  onClearFocusedDocument,
}: DocumentLibraryViewProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ready" | "processing" | "failed">(
    "all"
  );
  const [typeFilter, setTypeFilter] = useState<"all" | "pdf" | "docx" | "txt">("all");
  const [sortOrder, setSortOrder] = useState<DocSortOrder>("newest");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetProjectId, setTargetProjectId] = useState<string>("");
  const [isAttaching, setIsAttaching] = useState(false);

  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<DocumentItem | null>(null);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  // Document details drawer state
  const [inspectedDocId, setInspectedDocId] = useState<string | null>(null);
  const [drawerProjectId, setDrawerProjectId] = useState<string>("");
  const [isDrawerAttaching, setIsDrawerAttaching] = useState(false);

  useEffect(() => {
    if (!focusedDocumentId) return;
    setInspectedDocId(focusedDocumentId);
    onClearFocusedDocument?.();
  }, [focusedDocumentId, onClearFocusedDocument]);

  useEffect(() => {
    if (!isUploading) {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSeconds((p) => p + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isUploading]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && inspectedDocId) {
        setInspectedDocId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectedDocId]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    projects.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [projects]);

  const filteredDocuments = useMemo(() => {
    return documents
      .filter((doc) => {
        if (statusFilter !== "all" && doc.status !== statusFilter) return false;
        if (typeFilter !== "all" && doc.file_type !== typeFilter) return false;
        const q = searchQuery.trim().toLowerCase();
        if (q && !doc.filename.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortOrder === "name") return a.filename.localeCompare(b.filename);
        if (sortOrder === "chunks") return b.chunk_count - a.chunk_count;
        if (sortOrder === "size") return b.file_size_bytes - a.file_size_bytes;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
  }, [documents, statusFilter, typeFilter, searchQuery, sortOrder]);

  const inspectedDoc = useMemo(
    () => documents.find((d) => d.id === inspectedDocId) ?? null,
    [documents, inspectedDocId]
  );

  const selectedReadyIds = useMemo(
    () =>
      selectedIds.filter((id) => documents.find((d) => d.id === id)?.status === "ready"),
    [selectedIds, documents]
  );

  const allFilteredSelected =
    filteredDocuments.length > 0 &&
    filteredDocuments.every((doc) => selectedIds.includes(doc.id));

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || isUploading) return;
    await onUpload(files[0]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleReplaceFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !replaceTargetId) return;
    const id = replaceTargetId;
    setReplaceTargetId(null);
    if (replaceInputRef.current) replaceInputRef.current.value = "";
    await onReplaceFailed(id, files[0]);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredDocuments.map((d) => d.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const combined = new Set([...selectedIds, ...filteredDocuments.map((d) => d.id)]);
      setSelectedIds(Array.from(combined));
    }
  };

  const handleAttachSelected = async () => {
    if (!targetProjectId || selectedReadyIds.length === 0) return;
    setIsAttaching(true);
    try {
      await onAttachToProject(targetProjectId, selectedReadyIds);
      setSelectedIds([]);
    } finally {
      setIsAttaching(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsBulkDeleting(true);
    try {
      await onBulkDelete(selectedIds);
      setSelectedIds([]);
      setConfirmBulkDeleteOpen(false);
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleDrawerAttach = async () => {
    if (!inspectedDoc || !drawerProjectId) return;
    setIsDrawerAttaching(true);
    try {
      await onAttachToProject(drawerProjectId, [inspectedDoc.id]);
      setDrawerProjectId("");
    } finally {
      setIsDrawerAttaching(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full space-y-6">
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          disabled={isUploading}
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={(e) => void handleReplaceFiles(e.target.files)}
        />

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#202020] pb-6">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Corpus Management
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              Document Library ({documents.length})
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {documents.some((d) => d.status === "ready") && (
              <Button variant="outline" onClick={onQueryCorpus}>
                <Search className="h-4 w-4" />
                <span>Query Corpus</span>
              </Button>
            )}
            <Button onClick={() => inputRef.current?.click()} disabled={isUploading}>
              <Upload className="h-4 w-4" />
              <span>{isUploading ? "Indexing..." : "Upload Document"}</span>
            </Button>
          </div>
        </div>

        {/* Prominent Upload Dropzone */}
        <button
          type="button"
          disabled={isUploading}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isUploading) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={cn(
            "w-full rounded-md border border-dashed px-6 py-9 text-center transition-colors cursor-pointer disabled:cursor-not-allowed",
            isDragging
              ? "border-[#F5F5F5] bg-[#171717]"
              : "border-[#292929] bg-[#111111] hover:border-[#71717A]"
          )}
        >
          {isUploading ? (
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-7 w-7 animate-spin text-[#F5F5F5]" />
              <p className="text-[16px] font-semibold text-[#F5F5F5]">
                Uploading &amp; indexing {uploadingFilename || "document"}
                {uploadingSizeBytes ? ` (${formatBytes(uploadingSizeBytes)})` : ""} ·{" "}
                {elapsedSeconds}s
              </p>
              <p className="text-[14px] text-[#A1A1AA]">
                Extracting structured text → section-aware chunking → 768-dim Gemini embeddings →
                Supabase pgvector &amp; FTS indexing.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2.5">
              <FileUp className="h-7 w-7 text-[#A1A1AA]" />
              <p className="text-[16px] font-medium text-[#F5F5F5]">
                Drag &amp; drop PDF, DOCX, or TXT files here, or click to browse
              </p>
              <p className="text-[13px] text-[#71717A]">
                PDF preserves physical page coordinates · DOCX preserves section hierarchy · Max 10 MB
              </p>
            </div>
          )}
        </button>

        {/* Search, Filter, Sort & List/Grid View Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#71717A]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search filenames..."
                className="h-10 w-full rounded-md border border-[#292929] bg-[#111111] pl-9 pr-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="ready">Indexed</option>
              <option value="processing">Processing</option>
              <option value="failed">Failed</option>
            </select>

            <select
              aria-label="Filter by file type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="pdf">PDF</option>
              <option value="docx">DOCX</option>
              <option value="txt">TXT</option>
            </select>

            <select
              aria-label="Sort documents"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as DocSortOrder)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="newest">Sort: Newest</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="chunks">Sort: Most Chunks</option>
              <option value="size">Sort: Largest File</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {filteredDocuments.length > 0 && (
              <Button variant="outline" size="sm" onClick={toggleSelectAllFiltered}>
                <Check className="h-3.5 w-3.5" />
                <span>{allFilteredSelected ? "Deselect All" : "Select All"}</span>
              </Button>
            )}

            <div className="inline-flex rounded-md border border-[#292929] bg-[#111111] p-1">
              <button
                type="button"
                aria-label="List view"
                onClick={() => setViewMode("list")}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded cursor-pointer transition-colors",
                  viewMode === "list"
                    ? "bg-[#F5F5F5] text-[#080808]"
                    : "text-[#71717A] hover:text-[#F5F5F5]"
                )}
              >
                <LayoutList className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode("grid")}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded cursor-pointer transition-colors",
                  viewMode === "grid"
                    ? "bg-[#F5F5F5] text-[#080808]"
                    : "text-[#71717A] hover:text-[#F5F5F5]"
                )}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#71717A] bg-[#171717] px-4 py-3">
            <div className="flex items-center gap-3 text-[14px]">
              <span className="font-semibold text-[#F5F5F5]">
                {selectedIds.length} document(s) selected
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-[13px] text-[#A1A1AA] underline hover:text-[#F5F5F5] cursor-pointer"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {projects.length > 0 && selectedReadyIds.length > 0 && (
                <>
                  <select
                    aria-label="Select project to attach"
                    value={targetProjectId}
                    onChange={(e) => setTargetProjectId(e.target.value)}
                    className="h-9 rounded-md border border-[#292929] bg-[#111111] px-3 text-[13px] text-[#F5F5F5]"
                  >
                    <option value="">Attach ready docs to project...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    disabled={!targetProjectId || isAttaching}
                    onClick={() => void handleAttachSelected()}
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>{isAttaching ? "Adding..." : `Attach (${selectedReadyIds.length})`}</span>
                  </Button>
                </>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmBulkDeleteOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Selected ({selectedIds.length})</span>
              </Button>
            </div>
          </div>
        )}

        {/* Document List / Grid */}
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-3"
              >
                <Skeleton className="h-5 w-72" />
                <Skeleton className="h-4 w-48" />
              </div>
            ))}
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-10 text-center space-y-3">
            <FileText className="mx-auto h-7 w-7 text-[#71717A]" />
            <p className="text-[16px] font-medium text-[#F5F5F5]">
              {documents.length === 0
                ? "No documents uploaded yet"
                : "No documents match the selected filters"}
            </p>
            <p className="text-[14px] text-[#71717A]">
              {documents.length === 0
                ? "Upload a PDF, DOCX, or TXT document above to begin indexing."
                : "Clear your filename search or status/type filters to view all files."}
            </p>
          </div>
        ) : viewMode === "grid" ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filteredDocuments.map((doc) => {
              const isSelected = selectedIds.includes(doc.id);
              const isDeleting = deletingId === doc.id;
              const isRetrying = retryingId === doc.id;
              const associatedNames = (doc.project_ids || [])
                .map((pid) => projectNameById.get(pid))
                .filter(Boolean) as string[];

              return (
                <div
                  key={doc.id}
                  className={cn(
                    "flex min-h-[210px] flex-col justify-between rounded-md border bg-[#111111] p-5 transition-colors",
                    isSelected ? "border-[#F5F5F5]" : "border-[#292929] hover:border-[#71717A]"
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleSelect(doc.id)}
                        aria-label={`Select ${doc.filename}`}
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded border cursor-pointer",
                          isSelected
                            ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#080808]"
                            : "border-[#292929] bg-[#080808] hover:border-[#71717A]"
                        )}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <Badge variant="default">{doc.file_type.toUpperCase()}</Badge>
                        {isRetrying || doc.status === "processing" ? (
                          <Badge variant="outline">Processing</Badge>
                        ) : doc.status === "ready" ? (
                          <Badge variant="solid">Indexed</Badge>
                        ) : (
                          <Badge variant="outline">Failed</Badge>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setInspectedDocId(doc.id)}
                      className="block w-full text-left cursor-pointer"
                    >
                      <h2
                        title={doc.filename}
                        className="line-clamp-2 break-words text-[16px] font-semibold text-[#F5F5F5] hover:underline"
                      >
                        {doc.filename}
                      </h2>
                    </button>

                    <p className="text-[13px] text-[#A1A1AA]">
                      {doc.chunk_count} chunks ·{" "}
                      {doc.page_count !== null ? `${doc.page_count} pages` : "Page count N/A"} ·{" "}
                      {formatBytes(doc.file_size_bytes)}
                    </p>

                    {associatedNames.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {associatedNames.map((name) => (
                          <Badge key={name} variant="muted">
                            {name}
                          </Badge>
                        ))}
                      </div>
                    )}

                    {doc.status === "failed" && doc.error_message && (
                      <p className="line-clamp-2 text-[13px] text-[#D4D4D8]">
                        {doc.error_message}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#202020] pt-3">
                    <span className="text-[12px] text-[#71717A]">
                      {formatRelativeTime(doc.created_at)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setInspectedDocId(doc.id)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Details</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={isDeleting || isRetrying}
                        aria-label={`Delete ${doc.filename}`}
                        onClick={() => setConfirmDeleteDoc(doc)}
                        className="h-9 w-9"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-[#202020] rounded-md border border-[#292929] bg-[#111111]">
            {filteredDocuments.map((doc) => {
              const isSelected = selectedIds.includes(doc.id);
              const isDeleting = deletingId === doc.id;
              const isRetrying = retryingId === doc.id;
              const associatedNames = (doc.project_ids || [])
                .map((pid) => projectNameById.get(pid))
                .filter(Boolean) as string[];

              return (
                <div
                  key={doc.id}
                  className="flex min-h-[76px] flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-[#171717]/70"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3.5">
                    <button
                      type="button"
                      onClick={() => toggleSelect(doc.id)}
                      aria-label={`Select ${doc.filename}`}
                      className={cn(
                        "mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded border cursor-pointer",
                        isSelected
                          ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#080808]"
                          : "border-[#292929] bg-[#080808] hover:border-[#71717A]"
                      )}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <FileText className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                        <button
                          type="button"
                          onClick={() => setInspectedDocId(doc.id)}
                          title={doc.filename}
                          className="break-all text-left text-[16px] font-semibold text-[#F5F5F5] hover:underline cursor-pointer"
                        >
                          {doc.filename}
                        </button>
                        <Badge variant="default">{doc.file_type.toUpperCase()}</Badge>

                        {isRetrying || doc.status === "processing" ? (
                          <Badge variant="outline">
                            <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            Processing
                          </Badge>
                        ) : doc.status === "ready" ? (
                          <Badge variant="solid">Indexed</Badge>
                        ) : (
                          <Badge variant="outline">
                            <AlertCircle className="mr-1 h-3 w-3" />
                            Failed
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#A1A1AA]">
                        <span>{doc.chunk_count} chunks</span>
                        <span>·</span>
                        <span>
                          {doc.page_count !== null
                            ? `${doc.page_count} pages`
                            : "Page count N/A"}
                        </span>
                        <span>·</span>
                        <span>{formatBytes(doc.file_size_bytes)}</span>
                        <span>·</span>
                        <span>Uploaded {formatRelativeTime(doc.created_at)}</span>
                      </div>

                      {associatedNames.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-[12px] text-[#71717A]">Projects:</span>
                          {associatedNames.map((name) => (
                            <Badge key={name} variant="muted">
                              {name}
                            </Badge>
                          ))}
                        </div>
                      )}

                      {doc.status === "failed" && doc.error_message && (
                        <p className="text-[13px] text-[#D4D4D8]">
                          Failure reason: {doc.error_message}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setInspectedDocId(doc.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Details</span>
                    </Button>

                    {doc.status === "failed" &&
                      (doc.retryable ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isRetrying || isDeleting}
                          onClick={() => void onRetry(doc.id)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{isRetrying ? "Retrying..." : "Retry"}</span>
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isUploading || isDeleting}
                          onClick={() => {
                            setReplaceTargetId(doc.id);
                            replaceInputRef.current?.click();
                          }}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>Re-upload</span>
                        </Button>
                      ))}

                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={isDeleting || isRetrying}
                      aria-label={`Delete ${doc.filename}`}
                      onClick={() => setConfirmDeleteDoc(doc)}
                    >
                      {isDeleting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Document Details Slide-Over Drawer */}
      {inspectedDoc && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setInspectedDocId(null)}
          />
          <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#292929] bg-[#0B0B0B]">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#202020] px-5">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-[#A1A1AA]" />
                <span className="text-[15px] font-semibold text-[#F5F5F5]">
                  Document Metadata
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close document drawer"
                onClick={() => setInspectedDocId(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Badge variant="default">{inspectedDoc.file_type.toUpperCase()}</Badge>
                  <Badge variant={inspectedDoc.status === "ready" ? "solid" : "outline"}>
                    {inspectedDoc.status === "ready"
                      ? "Indexed"
                      : inspectedDoc.status === "processing"
                        ? "Processing"
                        : "Failed"}
                  </Badge>
                </div>
                <h2 className="break-words text-[18px] font-semibold text-[#F5F5F5]">
                  {inspectedDoc.filename}
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-3.5 rounded-md border border-[#292929] bg-[#111111] p-4 text-[14px]">
                <div>
                  <span className="text-[12px] text-[#71717A]">File Size</span>
                  <p className="mt-0.5 font-medium text-[#F5F5F5]">
                    {formatBytes(inspectedDoc.file_size_bytes)}
                  </p>
                </div>
                <div>
                  <span className="text-[12px] text-[#71717A]">Indexed Chunks</span>
                  <p className="mt-0.5 font-mono text-[#F5F5F5]">{inspectedDoc.chunk_count}</p>
                </div>
                <div>
                  <span className="text-[12px] text-[#71717A]">Page Count</span>
                  <p className="mt-0.5 font-medium text-[#F5F5F5]">
                    {inspectedDoc.page_count !== null
                      ? `${inspectedDoc.page_count} pages`
                      : "Unavailable (non-paginated)"}
                  </p>
                </div>
                <div>
                  <span className="text-[12px] text-[#71717A]">Uploaded</span>
                  <p className="mt-0.5 text-[#F5F5F5]">
                    {new Date(inspectedDoc.created_at).toLocaleDateString()}
                  </p>
                </div>
                <div className="col-span-2">
                  <span className="text-[12px] text-[#71717A]">Document ID</span>
                  <p className="mt-0.5 truncate font-mono text-[12px] text-[#A1A1AA]">
                    {inspectedDoc.id}
                  </p>
                </div>
              </div>

              {inspectedDoc.error_message && (
                <div className="rounded-md border border-[#292929] bg-[#171717] p-4 space-y-1.5">
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#A1A1AA]">
                    Indexing Diagnostic
                  </p>
                  <p className="text-[14px] leading-relaxed text-[#F5F5F5]">
                    {inspectedDoc.error_message}
                  </p>
                </div>
              )}

              <div className="rounded-md border border-[#292929] bg-[#111111] p-4 space-y-3">
                <h3 className="text-[14px] font-semibold text-[#F5F5F5]">
                  Project Assignments ({inspectedDoc.project_ids.length})
                </h3>
                {inspectedDoc.project_ids.length === 0 ? (
                  <p className="text-[13px] text-[#71717A]">
                    Not attached to any research project yet.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {inspectedDoc.project_ids.map((pid) => (
                      <Badge key={pid} variant="default">
                        {projectNameById.get(pid) ?? pid}
                      </Badge>
                    ))}
                  </div>
                )}

                {inspectedDoc.status === "ready" && projects.length > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <select
                      aria-label="Assign document to project"
                      value={drawerProjectId}
                      onChange={(e) => setDrawerProjectId(e.target.value)}
                      className="h-9 flex-1 rounded-md border border-[#292929] bg-[#080808] px-3 text-[13px] text-[#F5F5F5]"
                    >
                      <option value="">Assign to project...</option>
                      {projects
                        .filter((p) => !inspectedDoc.project_ids.includes(p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <Button
                      size="sm"
                      disabled={!drawerProjectId || isDrawerAttaching}
                      onClick={() => void handleDrawerAttach()}
                    >
                      {isDrawerAttaching ? "Adding..." : "Assign"}
                    </Button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2.5 border-t border-[#202020] p-4">
              <Button
                variant="outline"
                onClick={() => {
                  setConfirmDeleteDoc(inspectedDoc);
                }}
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete</span>
              </Button>
              {inspectedDoc.status === "ready" && (
                <Button
                  onClick={() => {
                    setInspectedDocId(null);
                    onQueryCorpus();
                  }}
                >
                  <Search className="h-4 w-4" />
                  <span>Query in Research</span>
                </Button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Single Delete Confirmation Modal */}
      <Dialog
        open={confirmDeleteDoc !== null}
        onOpenChange={(open) => !open && setConfirmDeleteDoc(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete document</DialogTitle>
            <DialogDescription>
              Permanently delete{" "}
              <span className="font-medium text-[#F5F5F5]">{confirmDeleteDoc?.filename}</span>?
              This removes the document from all projects and cascades deletion to all{" "}
              {confirmDeleteDoc?.chunk_count ?? 0} vector chunks in PostgreSQL.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDeleteDoc(null)}
              disabled={deletingId !== null}
            >
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!confirmDeleteDoc) return;
                const id = confirmDeleteDoc.id;
                await onDelete(id);
                setSelectedIds((prev) => prev.filter((item) => item !== id));
                if (inspectedDocId === id) setInspectedDocId(null);
                setConfirmDeleteDoc(null);
              }}
              disabled={deletingId !== null}
            >
              {deletingId ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Modal */}
      <Dialog
        open={confirmBulkDeleteOpen}
        onOpenChange={(open) => !open && setConfirmBulkDeleteOpen(false)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete selected documents</DialogTitle>
            <DialogDescription>
              Permanently delete <span className="font-medium text-[#F5F5F5]">{selectedIds.length}</span>{" "}
              selected document(s)? This cascades deletion to all indexed chunks and embeddings in
              PostgreSQL.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmBulkDeleteOpen(false)}
              disabled={isBulkDeleting}
            >
              Cancel
            </Button>
            <Button onClick={() => void handleConfirmBulkDelete()} disabled={isBulkDeleting}>
              {isBulkDeleting ? "Deleting..." : `Delete (${selectedIds.length})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
