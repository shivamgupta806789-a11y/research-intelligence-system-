import { useMemo, useState } from "react";
import { ArrowUpRight, FolderKanban, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";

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
import { formatRelativeTime } from "@/lib/utils";
import type { ProjectItem } from "@/types/api";

interface ProjectsListViewProps {
  projects: ProjectItem[];
  onSelectProject: (projectId: string) => void;
  onOpenCreateProject: () => void;
  onUpdateProject: (projectId: string, payload: { name: string; description: string }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
}

type ProjectStatusFilter = "all" | "active" | "ready" | "empty";
type ProjectSortOrder = "recent" | "name" | "documents";

function getProjectStatus(project: ProjectItem): {
  key: Exclude<ProjectStatusFilter, "all">;
  label: string;
} {
  if (project.run_count > 0) return { key: "active", label: "Active Research" };
  if (project.document_count > 0) return { key: "ready", label: "Ready to Research" };
  return { key: "empty", label: "Needs Documents" };
}

export function ProjectsListView({
  projects,
  onSelectProject,
  onOpenCreateProject,
  onUpdateProject,
  onDeleteProject,
}: ProjectsListViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatusFilter>("all");
  const [sortOrder, setSortOrder] = useState<ProjectSortOrder>("recent");

  const [editTarget, setEditTarget] = useState<ProjectItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ProjectItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects
      .filter((p) => {
        if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
          return false;
        }
        if (statusFilter !== "all" && getProjectStatus(p).key !== statusFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortOrder === "name") return a.name.localeCompare(b.name);
        if (sortOrder === "documents") return b.document_count - a.document_count;
        return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      });
  }, [projects, searchQuery, statusFilter, sortOrder]);

  const handleSaveEdit = async () => {
    if (!editTarget || !editName.trim()) return;
    setIsSavingEdit(true);
    try {
      await onUpdateProject(editTarget.id, {
        name: editName.trim(),
        description: editDesc.trim(),
      });
      setEditTarget(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await onDeleteProject(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 sm:py-8 lg:px-9">
      <div className="w-full space-y-7">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#202020] pb-6">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#71717A]">
              Project Workspaces
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              Research Projects ({projects.length})
            </h1>
          </div>

          <Button onClick={onOpenCreateProject}>
            <Plus className="h-4 w-4" />
            <span>New Project</span>
          </Button>
        </div>

        {/* Search, Filter & Sort Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#71717A]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search project names or scope..."
                className="h-10 w-full rounded-md border border-[#292929] bg-[#111111] pl-9 pr-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter projects by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ProjectStatusFilter)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Research</option>
              <option value="ready">Ready to Research</option>
              <option value="empty">Needs Documents</option>
            </select>

            <select
              aria-label="Sort projects"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as ProjectSortOrder)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="recent">Sort: Recent Activity</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="documents">Sort: Document Count</option>
            </select>
          </div>

          <span className="text-[13px] text-[#71717A]">
            Showing {filtered.length} of {projects.length}
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-10 text-center space-y-3.5">
            <FolderKanban className="mx-auto h-8 w-8 text-[#71717A]" />
            <p className="text-[16px] font-medium text-[#F5F5F5]">
              {projects.length === 0
                ? "No research projects created yet"
                : "No projects match your current filters"}
            </p>
            <p className="mx-auto max-w-lg text-[14px] leading-relaxed text-[#A1A1AA]">
              {projects.length === 0
                ? "Create a Research Project to isolate document collections, execute scoped hybrid RRF synthesis, capture findings, and write notes."
                : "Adjust your search query or status filter to see more workspaces."}
            </p>
            {projects.length === 0 ? (
              <Button onClick={onOpenCreateProject}>
                <Plus className="h-4 w-4" />
                <span>Create Project</span>
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("all");
                }}
              >
                Reset Filters
              </Button>
            )}
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((project) => {
              const status = getProjectStatus(project);
              return (
                <div
                  key={project.id}
                  className="group flex min-h-[200px] flex-col justify-between rounded-md border border-[#292929] bg-[#111111] p-6 transition-colors hover:border-[#71717A]"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <Badge variant={status.key === "active" ? "solid" : "default"}>
                        {status.label}
                      </Badge>

                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit project ${project.name}`}
                          onClick={() => {
                            setEditTarget(project);
                            setEditName(project.name);
                            setEditDesc(project.description);
                          }}
                          className="h-8 w-8"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete project ${project.name}`}
                          onClick={() => setDeleteTarget(project)}
                          className="h-8 w-8"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectProject(project.id)}
                      className="block w-full text-left cursor-pointer"
                    >
                      <h2 className="truncate text-[17px] font-semibold text-[#F5F5F5] group-hover:underline">
                        {project.name}
                      </h2>
                      <p className="mt-1.5 line-clamp-2 text-[14px] leading-relaxed text-[#A1A1AA]">
                        {project.description || "No project scope description provided."}
                      </p>
                    </button>
                  </div>

                  <div className="mt-5 space-y-3 border-t border-[#202020] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#71717A]">
                      <span>
                        {project.document_count} docs · {project.run_count} runs ·{" "}
                        {project.saved_finding_count} saved · {project.note_count} notes
                      </span>
                      <span>{formatRelativeTime(project.updated_at)}</span>
                    </div>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onSelectProject(project.id)}
                      className="w-full"
                    >
                      <span>Open Workspace</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Project Modal */}
      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit research project</DialogTitle>
            <DialogDescription>
              Update the project name and research scope.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3.5">
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Project name"
              className="h-10 w-full rounded-md border border-[#292929] bg-[#080808] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            />
            <textarea
              rows={3}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Project description"
              className="w-full rounded-md border border-[#292929] bg-[#080808] p-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={isSavingEdit}>
              Cancel
            </Button>
            <Button
              disabled={!editName.trim() || isSavingEdit}
              onClick={() => void handleSaveEdit()}
            >
              {isSavingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Project Confirmation Modal */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete research project</DialogTitle>
            <DialogDescription>
              Delete <span className="font-medium text-[#F5F5F5]">{deleteTarget?.name}</span>?
              This permanently removes the project&apos;s research runs, findings, and notes.
              Original uploaded documents remain preserved in All Documents.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button onClick={() => void handleConfirmDelete()} disabled={isDeleting}>
              {isDeleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Deleting...</span>
                </>
              ) : (
                "Delete Project"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
