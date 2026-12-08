import { useEffect, useState } from "react";
import {
  Bookmark,
  FileText,
  FolderPlus,
  Loader2,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Unlink,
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
import { api } from "@/lib/api";
import { cn, formatBytes, formatFindingType, formatRelativeTime } from "@/lib/utils";
import type {
  DocumentItem,
  InspectedEvidence,
  NoteItem,
  ProjectDetailResponse,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";

type ProjectTab = "overview" | "documents" | "research" | "findings" | "notes";

interface ProjectWorkspaceViewProps {
  projectId: string;
  allDocuments: DocumentItem[];
  onRefreshGlobal: () => Promise<void>;
  onOpenResearchRun: (run: ResearchRunItem) => void;
  onInspectRun: (run: ResearchRunItem) => void;
  onInspectFinding: (finding: ResearchFindingItem) => void;
  onStartProjectResearch: (projectId: string) => void;
  onInspectEvidence: (ev: InspectedEvidence) => void;
  onOpenReport: (runId: string) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onToast: (title: string, variant?: "default" | "error") => void;
}

export function ProjectWorkspaceView({
  projectId,
  allDocuments,
  onRefreshGlobal,
  onOpenResearchRun,
  onInspectRun,
  onInspectFinding,
  onStartProjectResearch,
  onInspectEvidence,
  onOpenReport,
  onDeleteProject,
  onToast,
}: ProjectWorkspaceViewProps) {
  const [tab, setTab] = useState<ProjectTab>("overview");
  const [detail, setDetail] = useState<ProjectDetailResponse | null>(null);
  const [runs, setRuns] = useState<ResearchRunItem[]>([]);
  const [findings, setFindings] = useState<ResearchFindingItem[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Edit project modal
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Attach document modal
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachIds, setAttachIds] = useState<string[]>([]);
  const [isAttaching, setIsAttaching] = useState(false);

  // Notes editor state
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Delete project / note confirmations
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [deleteNoteTarget, setDeleteNoteTarget] = useState<NoteItem | null>(null);
  const [isDeletingNote, setIsDeletingNote] = useState(false);

  const loadWorkspace = async () => {
    setIsLoading(true);
    try {
      const [projRes, runsRes, findingsRes, notesRes] = await Promise.all([
        api.getProject(projectId),
        api.listProjectResearch(projectId),
        api.listFindings({ project_id: projectId }),
        api.listProjectNotes(projectId),
      ]);
      setDetail(projRes);
      setRuns(runsRes.runs);
      setFindings(findingsRes.findings);
      setNotes(notesRes.notes);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to load project.", "error");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (isLoading || !detail) {
    return (
      <div className="flex flex-1 items-center justify-center text-[14px] text-[#71717A]">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin" />
        <span>Loading project workspace...</span>
      </div>
    );
  }

  const { project, documents } = detail;
  const attachedSet = new Set(documents.map((d) => d.id));
  const availableToAttach = allDocuments.filter(
    (d) => d.status === "ready" && !attachedSet.has(d.id)
  );

  const handleSaveProjectEdit = async () => {
    if (!editName.trim()) return;
    setIsSavingEdit(true);
    try {
      await api.updateProject(project.id, {
        name: editName.trim(),
        description: editDesc.trim(),
      });
      await loadWorkspace();
      await onRefreshGlobal();
      setEditOpen(false);
      onToast("Project updated.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update project.", "error");
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAttachDocuments = async () => {
    if (attachIds.length === 0) return;
    setIsAttaching(true);
    try {
      await api.addDocumentsToProject(project.id, attachIds);
      setAttachIds([]);
      setAttachOpen(false);
      await loadWorkspace();
      await onRefreshGlobal();
      onToast("Documents associated with project.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to attach documents.", "error");
    } finally {
      setIsAttaching(false);
    }
  };

  const handleDetachDocument = async (documentId: string) => {
    try {
      await api.removeDocumentFromProject(project.id, documentId);
      await loadWorkspace();
      await onRefreshGlobal();
      onToast("Document removed from project (original file kept in All Documents).");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to remove document.", "error");
    }
  };

  const handleToggleFindingSaved = async (finding: ResearchFindingItem) => {
    try {
      const updated = await api.setFindingSaved(finding.id, !finding.is_saved);
      setFindings((prev) => prev.map((f) => (f.id === finding.id ? updated : f)));
      await onRefreshGlobal();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update finding.", "error");
    }
  };

  const handleSaveNote = async () => {
    if (!noteContent.trim()) return;
    setIsSavingNote(true);
    try {
      if (editingNote) {
        const updated = await api.updateNote(editingNote.id, {
          title: noteTitle.trim() || "Research Note",
          content: noteContent.trim(),
        });
        setNotes((prev) => prev.map((n) => (n.id === editingNote.id ? updated : n)));
        setEditingNote(null);
        onToast("Note updated.");
      } else {
        const created = await api.createProjectNote(project.id, {
          title: noteTitle.trim() || "Research Note",
          content: noteContent.trim(),
        });
        setNotes((prev) => [created, ...prev]);
        onToast("Note saved.");
      }
      setNoteTitle("");
      setNoteContent("");
      await onRefreshGlobal();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save note.", "error");
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setIsDeletingNote(true);
    try {
      await api.deleteNote(noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      setDeleteNoteTarget(null);
      await onRefreshGlobal();
      onToast("Note deleted.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to delete note.", "error");
    } finally {
      setIsDeletingNote(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full space-y-7">
        {/* Project Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#202020] pb-5">
          <div className="min-w-0 space-y-1.5">
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Research Project
            </p>
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-[#F5F5F5]">
              {project.name}
            </h1>
            <p className="text-[15px] text-[#A1A1AA]">
              {project.description || "No project description."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => {
                setEditName(project.name);
                setEditDesc(project.description);
                setEditOpen(true);
              }}
            >
              <Pencil className="h-4 w-4" />
              <span>Edit</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="h-4 w-4" />
              <span>Delete</span>
            </Button>
            <Button onClick={() => onStartProjectResearch(project.id)}>
              <Search className="h-4 w-4" />
              <span>New Research</span>
            </Button>
          </div>
        </div>

        {/* 5 Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-[#202020]">
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "documents", label: `Documents (${documents.length})` },
              { id: "research", label: `Research (${runs.length})` },
              { id: "findings", label: `Findings (${findings.length})` },
              { id: "notes", label: `Notes (${notes.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "border-b-2 px-4 py-2.5 text-[14px] font-medium transition-colors cursor-pointer",
                tab === item.id
                  ? "border-[#F5F5F5] text-[#F5F5F5]"
                  : "border-transparent text-[#71717A] hover:text-[#F5F5F5]"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Overview */}
        {tab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                  Documents
                </p>
                <p className="mt-2 font-mono text-[30px] font-semibold leading-none text-[#F5F5F5]">
                  {documents.length}
                </p>
              </div>
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                  Research Runs
                </p>
                <p className="mt-2 font-mono text-[30px] font-semibold leading-none text-[#F5F5F5]">
                  {runs.length}
                </p>
              </div>
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                  Findings
                </p>
                <p className="mt-2 font-mono text-[30px] font-semibold leading-none text-[#F5F5F5]">
                  {findings.length}
                </p>
              </div>
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
                  Notes
                </p>
                <p className="mt-2 font-mono text-[30px] font-semibold leading-none text-[#F5F5F5]">
                  {notes.length}
                </p>
              </div>
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold text-[#F5F5F5]">
                    Collection Snapshot
                  </h2>
                  <Button variant="ghost" size="sm" onClick={() => setAttachOpen(true)}>
                    <FolderPlus className="h-4 w-4" />
                    <span>Add Docs</span>
                  </Button>
                </div>
                {documents.length === 0 ? (
                  <p className="text-[14px] leading-relaxed text-[#71717A]">
                    No documents attached yet. Add documents from your library to enable scoped
                    research.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {documents.slice(0, 5).map((doc) => (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded border border-[#202020] bg-[#171717] px-3.5 py-2.5 text-[14px]"
                      >
                        <span className="truncate font-medium text-[#F5F5F5]">{doc.filename}</span>
                        <Badge variant="default">{doc.file_type}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold text-[#F5F5F5]">
                    Latest Research Runs
                  </h2>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onStartProjectResearch(project.id)}
                  >
                    <Search className="h-4 w-4" />
                    <span>Run Query</span>
                  </Button>
                </div>
                {runs.length === 0 ? (
                  <p className="text-[14px] leading-relaxed text-[#71717A]">
                    No research runs in this project yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {runs.slice(0, 4).map((run) => (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => onOpenResearchRun(run)}
                        className="flex w-full items-center justify-between gap-3 rounded border border-[#202020] bg-[#171717] px-3.5 py-2.5 text-left text-[14px] hover:border-[#292929] cursor-pointer"
                      >
                        <span className="truncate text-[#F5F5F5]">{run.query}</span>
                        <span className="ml-2 shrink-0 text-[12px] text-[#71717A]">
                          {run.findings.length} findings
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Documents */}
        {tab === "documents" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[14px] text-[#A1A1AA]">
                Removing a document here only detaches it from this project; the file remains in
                All Documents.
              </p>
              <Button onClick={() => setAttachOpen(true)}>
                <FolderPlus className="h-4 w-4" />
                <span>Add Documents</span>
              </Button>
            </div>

            {documents.length === 0 ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-8 text-center text-[14px] text-[#71717A]">
                No documents attached to this project.
              </div>
            ) : (
              <div className="divide-y divide-[#202020] rounded-md border border-[#292929] bg-[#111111]">
                {documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                        <span className="truncate text-[15px] font-medium text-[#F5F5F5]">
                          {doc.filename}
                        </span>
                        <Badge variant="default">{doc.file_type}</Badge>
                        <Badge variant={doc.status === "ready" ? "solid" : "outline"}>
                          {doc.status}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-[13px] text-[#71717A]">
                        {doc.chunk_count} chunks
                        {doc.page_count !== null ? ` · ${doc.page_count} pages` : ""} ·{" "}
                        {formatBytes(doc.file_size_bytes)}
                      </p>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleDetachDocument(doc.id)}
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Research Runs */}
        {tab === "research" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[14px] text-[#A1A1AA]">
                All research runs are isolated strictly to this project&apos;s documents.
              </p>
              <Button onClick={() => onStartProjectResearch(project.id)}>
                <Plus className="h-4 w-4" />
                <span>Start Research Run</span>
              </Button>
            </div>

            {runs.length === 0 ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-8 text-center text-[14px] text-[#71717A]">
                No research runs recorded yet.
              </div>
            ) : (
              <div className="space-y-3">
                {runs.map((run) => (
                  <div
                    key={run.id}
                    className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenResearchRun(run)}
                        className="text-left text-[16px] font-semibold text-[#F5F5F5] hover:underline cursor-pointer"
                      >
                        {run.query}
                      </button>
                      <div className="flex items-center gap-2">
                        <Badge variant="default">{run.status}</Badge>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onInspectRun(run)}
                        >
                          Inspect
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onOpenReport(run.id)}
                        >
                          Research Brief
                        </Button>
                      </div>
                    </div>
                    <p className="text-[13px] text-[#71717A]">
                      {run.findings.length} findings · {run.result?.citations?.length ?? 0}{" "}
                      citations · {formatRelativeTime(run.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Findings */}
        {tab === "findings" && (
          <div className="space-y-3">
            {findings.length === 0 ? (
              <div className="rounded-md border border-[#292929] bg-[#111111] p-8 text-center text-[14px] text-[#71717A]">
                No findings generated in this project yet.
              </div>
            ) : (
              findings.map((finding) => (
                <div
                  key={finding.id}
                  className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="default">{formatFindingType(finding.finding_type)}</Badge>
                      <Badge variant="muted">confidence: {finding.confidence}</Badge>
                    </div>
                    <Button
                      variant={finding.is_saved ? "default" : "outline"}
                      size="sm"
                      onClick={() => void handleToggleFindingSaved(finding)}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      <span>{finding.is_saved ? "Saved" : "Save"}</span>
                    </Button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectFinding(finding)}
                    className="block w-full text-left text-[16px] font-semibold text-[#F5F5F5] hover:underline cursor-pointer"
                  >
                    {finding.claim}
                  </button>
                  <p className="text-[14px] leading-relaxed text-[#A1A1AA]">{finding.description}</p>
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
                          {ev.page_number !== null ? ` · p. ${ev.page_number}` : " · No page #"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 5: Notes CRUD */}
        {tab === "notes" && (
          <div className="space-y-5">
            <div className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#F5F5F5]">
                <NotebookPen className="h-4 w-4 text-[#A1A1AA]" />
                <span>{editingNote ? "Edit Research Note" : "Add Research Note"}</span>
              </div>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note title..."
                className="h-10 w-full rounded border border-[#292929] bg-[#080808] px-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
              />
              <textarea
                rows={4}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Record observations, open questions, or synthesis memos..."
                className="w-full rounded border border-[#292929] bg-[#080808] p-3.5 text-[14px] leading-relaxed text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                {editingNote && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setEditingNote(null);
                      setNoteTitle("");
                      setNoteContent("");
                    }}
                  >
                    Cancel Edit
                  </Button>
                )}
                <Button
                  disabled={!noteContent.trim() || isSavingNote}
                  onClick={() => void handleSaveNote()}
                >
                  {isSavingNote ? "Saving..." : editingNote ? "Update Note" : "Save Note"}
                </Button>
              </div>
            </div>

            {notes.length === 0 ? (
              <p className="py-6 text-center text-[14px] text-[#71717A]">
                No research notes in this project yet.
              </p>
            ) : (
              <div className="space-y-3">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-md border border-[#292929] bg-[#111111] p-5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-[15px] font-semibold text-[#F5F5F5]">{note.title}</h3>
                        <p className="mt-0.5 text-[12px] text-[#71717A]">
                          Updated {formatRelativeTime(note.updated_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit note ${note.title}`}
                          onClick={() => {
                            setEditingNote(note);
                            setNoteTitle(note.title);
                            setNoteContent(note.content);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete note ${note.title}`}
                          onClick={() => setDeleteNoteTarget(note)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#D4D4D8]">
                      {note.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit Project Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit project</DialogTitle>
            <DialogDescription>Update the research project name and scope.</DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3">
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Project name"
              className="h-10 w-full rounded border border-[#292929] bg-[#080808] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            />
            <textarea
              rows={3}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Project description"
              className="w-full rounded border border-[#292929] bg-[#080808] p-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!editName.trim() || isSavingEdit}
              onClick={() => void handleSaveProjectEdit()}
            >
              {isSavingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Attach Existing Documents Modal */}
      <Dialog open={attachOpen} onOpenChange={setAttachOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add documents to project</DialogTitle>
            <DialogDescription>
              Select documents from your library to associate with {project.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 max-h-64 overflow-y-auto space-y-2">
            {availableToAttach.length === 0 ? (
              <p className="py-4 text-center text-[14px] text-[#71717A]">
                All indexed library documents are already attached to this project.
              </p>
            ) : (
              availableToAttach.map((doc) => {
                const checked = attachIds.includes(doc.id);
                return (
                  <label
                    key={doc.id}
                    className="flex items-center gap-3 rounded border border-[#202020] bg-[#171717] px-3.5 py-2.5 text-[14px] cursor-pointer hover:border-[#292929]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setAttachIds((prev) =>
                          prev.includes(doc.id)
                            ? prev.filter((id) => id !== doc.id)
                            : [...prev, doc.id]
                        )
                      }
                    />
                    <span className="truncate flex-1 text-[#F5F5F5]">{doc.filename}</span>
                    <span className="shrink-0 text-[12px] text-[#71717A]">
                      {doc.chunk_count} chunks
                    </span>
                    <Badge variant="default">{doc.file_type.toUpperCase()}</Badge>
                  </label>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAttachOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={attachIds.length === 0 || isAttaching}
              onClick={() => void handleAttachDocuments()}
            >
              {isAttaching ? "Adding..." : `Add (${attachIds.length})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Project Confirmation */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete research project</DialogTitle>
            <DialogDescription>
              Delete <span className="font-medium text-[#F5F5F5]">{project.name}</span>? Runs,
              findings, and notes in this project will be removed; original documents remain in
              All Documents.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={isDeletingProject}
              onClick={async () => {
                setIsDeletingProject(true);
                try {
                  await onDeleteProject(project.id);
                  setDeleteOpen(false);
                } finally {
                  setIsDeletingProject(false);
                }
              }}
            >
              {isDeletingProject ? "Deleting..." : "Delete Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Note Confirmation */}
      <Dialog
        open={deleteNoteTarget !== null}
        onOpenChange={(open) => !open && setDeleteNoteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete research note</DialogTitle>
            <DialogDescription>
              Permanently delete note{" "}
              <span className="font-medium text-[#F5F5F5]">{deleteNoteTarget?.title}</span>?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteNoteTarget(null)}
              disabled={isDeletingNote}
            >
              Cancel
            </Button>
            <Button
              disabled={isDeletingNote}
              onClick={() => deleteNoteTarget && void handleDeleteNote(deleteNoteTarget.id)}
            >
              {isDeletingNote ? "Deleting..." : "Delete Note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
