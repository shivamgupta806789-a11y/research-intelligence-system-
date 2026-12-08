import { useMemo, useState } from "react";
import {
  FileSpreadsheet,
  History,
  MessageSquare,
  Play,
  Search,
  Trash2,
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
import { formatRelativeTime } from "@/lib/utils";
import type { ConversationItem, ProjectItem, ResearchRunItem } from "@/types/api";

interface ResearchHistoryViewProps {
  projects: ProjectItem[];
  runs: ResearchRunItem[];
  conversations: ConversationItem[];
  onOpenRun: (run: ResearchRunItem) => void;
  onInspectRun: (run: ResearchRunItem) => void;
  onOpenReport: (runId: string) => void;
  onOpenConversation: (conv: ConversationItem) => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onStartResearch: () => void;
}

type HistoryEntry =
  | {
      id: string;
      kind: "run";
      title: string;
      projectId: string | null;
      status: string;
      timestamp: string;
      run: ResearchRunItem;
    }
  | {
      id: string;
      kind: "conversation";
      title: string;
      projectId: string | null;
      status: string;
      timestamp: string;
      conv: ConversationItem;
    };

function getDateBucket(isoDate: string): string {
  const d = new Date(isoDate);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const entryDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - entryDay) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Earlier This Week";
  return "Older";
}

export function ResearchHistoryView({
  projects,
  runs,
  conversations,
  onOpenRun,
  onInspectRun,
  onOpenReport,
  onOpenConversation,
  onDeleteConversation,
  onStartResearch,
}: ResearchHistoryViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [kindFilter, setKindFilter] = useState<"all" | "run" | "conversation">("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [deleteTarget, setDeleteTarget] = useState<ConversationItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const projectNames = useMemo(() => {
    const m = new Map<string, string>();
    projects.forEach((p) => m.set(p.id, p.name));
    return m;
  }, [projects]);

  const combinedEntries = useMemo(() => {
    const list: HistoryEntry[] = [
      ...runs.map((run) => ({
        id: `run-${run.id}`,
        kind: "run" as const,
        title: run.query,
        projectId: run.project_id,
        status: run.status,
        timestamp: run.created_at,
        run,
      })),
      ...conversations.map((conv) => ({
        id: `conv-${conv.id}`,
        kind: "conversation" as const,
        title: conv.title,
        projectId: conv.project_id,
        status: "chat",
        timestamp: conv.updated_at || conv.created_at,
        conv,
      })),
    ];

    const q = searchQuery.trim().toLowerCase();

    return list
      .filter((entry) => {
        if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
        if (projectFilter === "__general__" && entry.projectId !== null) return false;
        if (projectFilter && projectFilter !== "__general__" && entry.projectId !== projectFilter) {
          return false;
        }
        if (statusFilter !== "all") {
          if (entry.kind === "conversation") return false;
          if (entry.status !== statusFilter) return false;
        }
        if (q) {
          const pName = entry.projectId ? projectNames.get(entry.projectId) || "" : "General Corpus";
          if (!entry.title.toLowerCase().includes(q) && !pName.toLowerCase().includes(q)) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [runs, conversations, searchQuery, projectFilter, kindFilter, statusFilter, projectNames]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ label: string; items: HistoryEntry[] }> = [];
    const byBucket = new Map<string, HistoryEntry[]>();
    const order = ["Today", "Yesterday", "Earlier This Week", "Older"];

    combinedEntries.forEach((entry) => {
      const bucket = getDateBucket(entry.timestamp);
      const list = byBucket.get(bucket) ?? [];
      list.push(entry);
      byBucket.set(bucket, list);
    });

    order.forEach((label) => {
      const items = byBucket.get(label);
      if (items && items.length > 0) groups.push({ label, items });
    });
    return groups;
  }, [combinedEntries]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await onDeleteConversation(deleteTarget.id);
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
              Audit Trail &amp; Sessions
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[30px] leading-[1.2] font-semibold tracking-tight text-[#F5F5F5]">
              Research History ({runs.length + conversations.length})
            </h1>
          </div>

          <Button onClick={onStartResearch}>
            <Play className="h-4 w-4" />
            <span>New Research</span>
          </Button>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#71717A]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search queries or chat titles..."
                className="h-10 w-full rounded-md border border-[#292929] bg-[#111111] pl-9 pr-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter history by type"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="all">All Activity</option>
              <option value="run">Research Runs Only</option>
              <option value="conversation">Chat Threads Only</option>
            </select>

            <select
              aria-label="Filter history by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="">All Scopes</option>
              <option value="__general__">General Corpus Q&amp;A</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  Project: {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter runs by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-10 rounded-md border border-[#292929] bg-[#111111] px-3.5 text-[14px] text-[#F5F5F5] focus:border-[#F5F5F5] focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="completed">Completed Runs</option>
              <option value="running">Running</option>
              <option value="failed">Failed Runs</option>
            </select>
          </div>

          <span className="text-[13px] text-[#71717A]">
            {runs.length} research runs · {conversations.length} chat threads
          </span>
        </div>

        {/* Grouped Chronological Activity */}
        {groupedByDate.length === 0 ? (
          <div className="rounded-md border border-[#292929] bg-[#111111] p-10 text-center space-y-3">
            <History className="mx-auto h-7 w-7 text-[#71717A]" />
            <p className="text-[16px] font-medium text-[#F5F5F5]">
              {runs.length + conversations.length === 0
                ? "No research runs or chat threads recorded yet"
                : "No history entries match your filters"}
            </p>
            <p className="text-[14px] text-[#71717A]">
              {runs.length + conversations.length === 0
                ? "Start a research session or corpus Q&A conversation to build your audit trail."
                : "Adjust your search or filter selections."}
            </p>
            {runs.length + conversations.length === 0 && (
              <Button onClick={onStartResearch}>Start Research Session</Button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {groupedByDate.map((group) => (
              <section key={group.label} className="space-y-3">
                <h2 className="text-[19px] font-semibold text-[#F5F5F5]">{group.label}</h2>

                <div className="space-y-3">
                  {group.items.map((entry) => {
                    if (entry.kind === "run") {
                      const run = entry.run;
                      const uniqueSourceDocs =
                        run.retrieval_metadata?.document_ids_hit?.length ??
                        new Set((run.result?.citations ?? []).map((c) => c.document_id)).size;

                      return (
                        <div
                          key={entry.id}
                          className="flex min-h-[76px] flex-wrap items-center justify-between gap-4 rounded-md border border-[#292929] bg-[#111111] p-5"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenRun(run)}
                            className="min-w-0 flex-1 text-left cursor-pointer space-y-2"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="solid">
                                <History className="mr-1 h-3 w-3" />
                                Research Run
                              </Badge>
                              <Badge variant="default">
                                {projectNames.get(run.project_id) || "Project"}
                              </Badge>
                              <Badge variant="muted">{run.status}</Badge>
                              <span className="text-[12px] text-[#71717A]">
                                {new Date(run.created_at).toLocaleString()} (
                                {formatRelativeTime(run.created_at)})
                              </span>
                            </div>

                            <p className="text-[16px] font-semibold text-[#F5F5F5] hover:underline">
                              {run.query}
                            </p>

                            <p className="text-[13px] text-[#A1A1AA]">
                              {run.findings.length}{" "}
                              {run.findings.length === 1 ? "finding" : "findings"} ·{" "}
                              {uniqueSourceDocs}{" "}
                              {uniqueSourceDocs === 1 ? "source document" : "source documents"} ·{" "}
                              {run.result?.citations?.length ?? 0} citations
                            </p>
                          </button>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onInspectRun(run)}
                            >
                              <span>Inspect</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onOpenReport(run.id)}
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              <span>Brief</span>
                            </Button>
                            <Button size="sm" onClick={() => onOpenRun(run)}>
                              <span>Reopen Session</span>
                            </Button>
                          </div>
                        </div>
                      );
                    }

                    const conv = entry.conv;
                    return (
                      <div
                        key={entry.id}
                        className="flex min-h-[72px] flex-wrap items-center justify-between gap-4 rounded-md border border-[#202020] bg-[#111111] p-5"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenConversation(conv)}
                          className="min-w-0 flex-1 text-left cursor-pointer space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">
                              <MessageSquare className="mr-1 h-3 w-3" />
                              Chat Thread
                            </Badge>
                            <Badge variant="muted">
                              {conv.project_id
                                ? projectNames.get(conv.project_id) || "Project"
                                : "General Corpus Q&A"}
                            </Badge>
                            <span className="text-[12px] text-[#71717A]">
                              {new Date(conv.updated_at).toLocaleString()} (
                              {formatRelativeTime(conv.updated_at)})
                            </span>
                          </div>
                          <p className="truncate text-[16px] font-semibold text-[#F5F5F5] hover:underline">
                            {conv.title}
                          </p>
                        </button>

                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenConversation(conv)}
                          >
                            <span>Reopen Chat</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete conversation ${conv.title}`}
                            onClick={() => setDeleteTarget(conv)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Delete Conversation Confirmation Modal */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete chat conversation</DialogTitle>
            <DialogDescription>
              Permanently delete conversation{" "}
              <span className="font-medium text-[#F5F5F5]">{deleteTarget?.title}</span> and all
              its messages?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button onClick={() => void handleConfirmDelete()} disabled={isDeleting}>
              {isDeleting ? "Deleting..." : "Delete Conversation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
