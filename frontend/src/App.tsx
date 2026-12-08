import { useCallback, useEffect, useState } from "react";
import { Layers, Menu } from "lucide-react";

import { RightIntelligencePanel } from "@/components/layout/RightIntelligencePanel";
import { Sidebar, type AppRoute } from "@/components/layout/Sidebar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToastViewport, type ToastItem } from "@/components/ui/toast";
import { DashboardView } from "@/components/views/DashboardView";
import { DocumentLibraryView } from "@/components/views/DocumentLibraryView";
import { FindingsExplorerView } from "@/components/views/FindingsExplorerView";
import { ProjectsListView } from "@/components/views/ProjectsListView";
import { ProjectWorkspaceView } from "@/components/views/ProjectWorkspaceView";
import { ResearchBriefView } from "@/components/views/ResearchBriefView";
import { ResearchHistoryView } from "@/components/views/ResearchHistoryView";
import { ResearchSessionView } from "@/components/views/ResearchSessionView";
import { SettingsView } from "@/components/views/SettingsView";
import { api, ApiError } from "@/lib/api";
import type {
  ConversationItem,
  DocumentItem,
  HealthResponse,
  InspectedEvidence,
  MessageItem,
  ProjectItem,
  ResearchFindingItem,
  ResearchRunItem,
} from "@/types/api";

const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".txt"]);

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "An unexpected error occurred.";
}

const ROUTE_TITLES: Record<AppRoute, string> = {
  dashboard: "Dashboard",
  research: "Research Session",
  projects: "Research Projects",
  project_detail: "Project Workspace",
  documents: "Document Library",
  history: "Research History",
  findings: "Findings Explorer",
  report: "Research Brief",
  settings: "Settings",
};

export function App() {
  const [route, setRoute] = useState<AppRoute>("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1280 : true
  );

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(true);

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadingFilename, setUploadingFilename] = useState<string | null>(null);
  const [uploadingSizeBytes, setUploadingSizeBytes] = useState<number | null>(null);
  const [retryingDocId, setRetryingDocId] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

  const [recentRuns, setRecentRuns] = useState<ResearchRunItem[]>([]);
  const [activeRun, setActiveRun] = useState<ResearchRunItem | null>(null);
  const [reportRunId, setReportRunId] = useState<string | null>(null);
  const [savedFindings, setSavedFindings] = useState<ResearchFindingItem[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const [inspectedEvidence, setInspectedEvidence] = useState<InspectedEvidence | null>(null);
  const [inspectedFinding, setInspectedFinding] = useState<ResearchFindingItem | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<MessageItem | null>(null);
  const [focusedDocumentId, setFocusedDocumentId] = useState<string | null>(null);
  const [prefillQuery, setPrefillQuery] = useState<string | null>(null);
  const [autoLaunchQuery, setAutoLaunchQuery] = useState<string | null>(null);

  // Create Project Modal
  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjDesc, setNewProjDesc] = useState("");
  const [isCreatingProj, setIsCreatingProj] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((title: string, variant: "default" | "error" = "default") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, title, variant }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const refreshHealth = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      setHealth(await api.getHealth());
    } catch {
      setHealth(null);
    } finally {
      setIsCheckingHealth(false);
    }
  }, []);

  const refreshAllData = useCallback(async () => {
    try {
      const [projRes, docsRes, savedRes, convRes, runsRes] = await Promise.all([
        api.listProjects(),
        api.listDocuments(),
        api.listFindings({ saved_only: true }),
        api.listConversations(),
        api.listAllResearch(),
      ]);
      setProjects(projRes.projects);
      setDocuments(docsRes.documents);
      setSavedFindings(savedRes.findings);
      setConversations(convRes.conversations);
      setRecentRuns(runsRes.runs);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    } finally {
      setIsLoadingDocuments(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void refreshHealth();
    void refreshAllData();
  }, [refreshHealth, refreshAllData]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1279px)");
    const handleViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setRightPanelOpen(false);
      }
    };
    media.addEventListener("change", handleViewportChange);
    return () => media.removeEventListener("change", handleViewportChange);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (mobileSidebarOpen) setMobileSidebarOpen(false);
      if (rightPanelOpen && window.innerWidth < 1280) setRightPanelOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileSidebarOpen, rightPanelOpen]);

  const handleCreateProject = async () => {
    if (!newProjName.trim()) return;
    setIsCreatingProj(true);
    try {
      const created = await api.createProject(newProjName.trim(), newProjDesc.trim());
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setNewProjName("");
      setNewProjDesc("");
      setCreateProjOpen(false);
      setRoute("project_detail");
      pushToast(`Project "${created.name}" created.`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    } finally {
      setIsCreatingProj(false);
    }
  };

  const handleUpdateProject = async (
    projectId: string,
    payload: { name: string; description: string }
  ) => {
    try {
      const updated = await api.updateProject(projectId, payload);
      setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
      pushToast(`Project "${updated.name}" updated.`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (activeProjectId === projectId) {
        setActiveProjectId(null);
        setActiveRun(null);
        if (route === "project_detail") setRoute("projects");
      }
      await refreshAllData();
      pushToast("Project deleted.");
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    }
  };

  const handleUploadDocument = async (file: File) => {
    const ext = file.name.includes(".")
      ? `.${file.name.split(".").pop()?.toLowerCase() || ""}`
      : "";
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      pushToast("Unsupported file type. Allowed types: PDF, DOCX, TXT.", "error");
      return;
    }
    if (file.size === 0) {
      pushToast("Uploaded file is empty.", "error");
      return;
    }
    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      pushToast("File exceeds the 10 MB upload limit.", "error");
      return;
    }

    setIsUploading(true);
    setUploadingFilename(file.name);
    setUploadingSizeBytes(file.size);

    try {
      const created = await api.uploadDocument(file);
      setDocuments((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
      pushToast(`Indexed "${created.filename}" (${created.chunk_count} chunks).`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
      await refreshAllData();
    } finally {
      setIsUploading(false);
      setUploadingFilename(null);
      setUploadingSizeBytes(null);
    }
  };

  const handleRetryDocument = async (documentId: string) => {
    setRetryingDocId(documentId);
    try {
      const updated = await api.retryDocument(documentId);
      setDocuments((prev) => prev.map((d) => (d.id === documentId ? updated : d)));
      pushToast(`Re-indexed "${updated.filename}".`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
      await refreshAllData();
    } finally {
      setRetryingDocId(null);
    }
  };

  const handleReplaceFailedDocument = async (failedDocId: string, file: File) => {
    await handleUploadDocument(file);
    try {
      await api.deleteDocument(failedDocId);
      setDocuments((prev) => prev.filter((d) => d.id !== failedDocId));
    } catch {
      await refreshAllData();
    }
  };

  const handleDeleteDocument = async (documentId: string) => {
    setDeletingDocId(documentId);
    try {
      await api.deleteDocument(documentId);
      setDocuments((prev) => prev.filter((d) => d.id !== documentId));
      await refreshAllData();
      pushToast("Document and associated vector chunks deleted.");
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleBulkDeleteDocuments = async (documentIds: string[]) => {
    try {
      await Promise.all(documentIds.map((id) => api.deleteDocument(id)));
      const deletedSet = new Set(documentIds);
      setDocuments((prev) => prev.filter((d) => !deletedSet.has(d.id)));
      await refreshAllData();
      pushToast(`Deleted ${documentIds.length} document(s) and associated chunks.`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
      await refreshAllData();
    }
  };

  const handleAttachToProject = async (projectId: string, documentIds: string[]) => {
    try {
      await api.addDocumentsToProject(projectId, documentIds);
      await refreshAllData();
      pushToast(`Added ${documentIds.length} document(s) to project.`);
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    }
  };

  const handleInspectEvidence = (ev: InspectedEvidence) => {
    setInspectedEvidence(ev);
    setRightPanelOpen(true);
  };

  const handleInspectRun = (run: ResearchRunItem) => {
    setActiveRun(run);
    setSelectedAnswer(null);
    setInspectedFinding(null);
    const firstCit = run.result?.citations?.[0];
    if (firstCit) {
      setInspectedEvidence({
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
    } else {
      setInspectedEvidence(null);
    }
    setRightPanelOpen(true);
  };

  const handleInspectFinding = (finding: ResearchFindingItem) => {
    if (!activeRun?.findings.some((f) => f.id === finding.id)) {
      setActiveRun(null);
      setSelectedAnswer(null);
    }
    setInspectedFinding(finding);
    const primaryEv = finding.evidence[0];
    if (primaryEv) {
      setInspectedEvidence({
        document_id: primaryEv.document_id,
        document_name: primaryEv.document_name,
        chunk_id: primaryEv.chunk_id,
        chunk_index: primaryEv.chunk_index,
        page_number: primaryEv.page_number,
        section_title: primaryEv.section_title,
        excerpt: primaryEv.excerpt,
        relevance_score: primaryEv.relevance_score,
        relationship: primaryEv.relationship,
        finding_claim: finding.claim,
        verification_status: "verified_finding_support",
      });
    }
    setRightPanelOpen(true);
  };

  const handleToggleSaveFindingFromInspector = async (finding: ResearchFindingItem) => {
    try {
      const updated = await api.setFindingSaved(finding.id, !finding.is_saved);
      setActiveRun((prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((f) => (f.id === updated.id ? updated : f)),
            }
          : prev
      );
      setInspectedFinding((prev) => (prev?.id === updated.id ? updated : prev));
      await refreshAllData();
      pushToast(updated.is_saved ? "Finding saved." : "Removed from saved findings.");
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    }
  };

  const handleOpenRun = (run: ResearchRunItem) => {
    setActiveProjectId(run.project_id);
    handleInspectRun(run);
    setRoute("research");
  };

  const handleOpenReport = (runId: string) => {
    const matched = recentRuns.find((r) => r.id === runId);
    if (matched) handleInspectRun(matched);
    setReportRunId(runId);
    setRoute("report");
  };

  const handleLaunchFollowUp = (question: string, projectId: string) => {
    setActiveProjectId(projectId);
    setSelectedAnswer(null);
    setAutoLaunchQuery(question);
    setRoute("research");
  };

  const handleOpenDocumentFromInspector = (documentId: string) => {
    setFocusedDocumentId(documentId);
    setRoute("documents");
  };

  const handleDeleteConversation = async (conversationId: string) => {
    try {
      await api.deleteConversation(conversationId);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
      }
      pushToast("Conversation deleted.");
    } catch (err) {
      pushToast(getErrorMessage(err), "error");
    }
  };

  const sidebarNode = (isMobile = false) => (
    <Sidebar
      activeRoute={route}
      onNavigate={(r) => {
        setRoute(r);
        if (isMobile) setMobileSidebarOpen(false);
      }}
      projects={projects}
      activeProjectId={activeProjectId}
      onSelectProject={(pid) => {
        setActiveProjectId(pid);
        setRoute("project_detail");
        if (isMobile) setMobileSidebarOpen(false);
      }}
      onOpenCreateProject={() => setCreateProjOpen(true)}
      health={health}
      isCheckingHealth={isCheckingHealth}
      collapsed={!isMobile && sidebarCollapsed}
      onToggleCollapse={() => setSidebarCollapsed((p) => !p)}
      onCloseMobile={isMobile ? () => setMobileSidebarOpen(false) : undefined}
    />
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#080808] text-[#F5F5F5]">
      {/* Desktop Sidebar */}
      <div className="hidden lg:flex">{sidebarNode(false)}</div>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative z-50 flex h-full">{sidebarNode(true)}</div>
        </div>
      )}

      {/* Center Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#080808]">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#202020] bg-[#080808] px-5 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="truncate text-[15px] font-semibold text-[#F5F5F5]">
              {ROUTE_TITLES[route]}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRightPanelOpen((p) => !p)}
              className="h-8 px-3 text-[13px]"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{rightPanelOpen ? "Hide Inspector" : "Inspector"}</span>
            </Button>
          </div>
        </header>

        {/* Active Route View */}
        <main className="flex min-w-0 flex-1 flex-col min-h-0 overflow-hidden">
          {route === "dashboard" && (
          <DashboardView
            isLoading={isLoadingDocuments}
            projects={projects}
            documents={documents}
            recentRuns={recentRuns}
            savedFindings={savedFindings}
            conversations={conversations}
            retryingDocId={retryingDocId}
            deletingDocId={deletingDocId}
            onNavigate={setRoute}
            onSelectProject={(pid) => {
              setActiveProjectId(pid);
              setRoute("project_detail");
            }}
            onOpenCreateProject={() => setCreateProjOpen(true)}
            onOpenRun={handleOpenRun}
            onInspectRun={handleInspectRun}
            onOpenConversation={(conv) => {
              setActiveProjectId(conv.project_id);
              setActiveConversationId(conv.id);
              setRoute("research");
            }}
            onOpenReport={handleOpenReport}
            onRetryDocument={handleRetryDocument}
            onDeleteDocument={handleDeleteDocument}
            onInspectFinding={handleInspectFinding}
          />
        )}

        {route === "projects" && (
          <ProjectsListView
            projects={projects}
            onSelectProject={(pid) => {
              setActiveProjectId(pid);
              setRoute("project_detail");
            }}
            onOpenCreateProject={() => setCreateProjOpen(true)}
            onUpdateProject={handleUpdateProject}
            onDeleteProject={handleDeleteProject}
          />
        )}

        {route === "project_detail" && activeProjectId && (
          <ProjectWorkspaceView
            projectId={activeProjectId}
            allDocuments={documents}
            onRefreshGlobal={refreshAllData}
            onOpenResearchRun={handleOpenRun}
            onInspectRun={handleInspectRun}
            onInspectFinding={handleInspectFinding}
            onStartProjectResearch={(pid) => {
              setActiveProjectId(pid);
              setRoute("research");
            }}
            onInspectEvidence={handleInspectEvidence}
            onOpenReport={handleOpenReport}
            onDeleteProject={handleDeleteProject}
            onToast={pushToast}
          />
        )}

        {route === "documents" && (
          <DocumentLibraryView
            documents={documents}
            projects={projects}
            isLoading={isLoadingDocuments}
            isUploading={isUploading}
            uploadingFilename={uploadingFilename}
            uploadingSizeBytes={uploadingSizeBytes}
            retryingId={retryingDocId}
            deletingId={deletingDocId}
            focusedDocumentId={focusedDocumentId}
            onClearFocusedDocument={() => setFocusedDocumentId(null)}
            onUpload={handleUploadDocument}
            onRetry={handleRetryDocument}
            onReplaceFailed={handleReplaceFailedDocument}
            onDelete={handleDeleteDocument}
            onBulkDelete={handleBulkDeleteDocuments}
            onAttachToProject={handleAttachToProject}
            onQueryCorpus={() => setRoute("research")}
          />
        )}

        {route === "research" && (
          <ResearchSessionView
            projects={projects}
            allDocuments={documents}
            selectedProjectId={activeProjectId}
            onSelectProjectId={(pid) => {
              setActiveProjectId(pid);
              setActiveRun(null);
              setSelectedAnswer(null);
              setInspectedFinding(null);
            }}
            activeRun={activeRun}
            onRunCompleted={(run) => {
              setActiveRun(run);
              setSelectedAnswer(null);
              setInspectedFinding(null);
              if (run) {
                setRecentRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
                void refreshAllData();
              } else {
                setInspectedEvidence(null);
              }
            }}
            onUpdateFinding={(updated) => {
              setActiveRun((prev) =>
                prev
                  ? {
                      ...prev,
                      findings: prev.findings.map((f) => (f.id === updated.id ? updated : f)),
                    }
                  : prev
              );
              setInspectedFinding((prev) => (prev?.id === updated.id ? updated : prev));
              void refreshAllData();
            }}
            onSelectAnswerMessage={(msg) => {
              setSelectedAnswer(msg);
              setActiveRun(null);
              setInspectedFinding(null);
            }}
            onInspectFinding={handleInspectFinding}
            onInspectEvidence={handleInspectEvidence}
            onOpenReport={handleOpenReport}
            onOpenCreateProject={() => setCreateProjOpen(true)}
            onNavigateToDocuments={() => setRoute("documents")}
            onToast={pushToast}
            activeConversationId={activeConversationId}
            onSelectConversationId={setActiveConversationId}
            prefillQuery={prefillQuery}
            onClearPrefillQuery={() => setPrefillQuery(null)}
            autoLaunchQuery={autoLaunchQuery}
            onClearAutoLaunchQuery={() => setAutoLaunchQuery(null)}
          />
        )}

        {route === "findings" && (
          <FindingsExplorerView
            projects={projects}
            onInspectEvidence={handleInspectEvidence}
            onInspectFinding={handleInspectFinding}
            onRefreshGlobal={refreshAllData}
            onToast={pushToast}
            onStartResearch={() => setRoute("research")}
          />
        )}

        {route === "history" && (
          <ResearchHistoryView
            projects={projects}
            runs={recentRuns}
            conversations={conversations}
            onOpenRun={handleOpenRun}
            onInspectRun={handleInspectRun}
            onOpenReport={handleOpenReport}
            onOpenConversation={(conv) => {
              setActiveProjectId(conv.project_id);
              setActiveConversationId(conv.id);
              setRoute("research");
            }}
            onDeleteConversation={handleDeleteConversation}
            onStartResearch={() => setRoute("research")}
          />
        )}

        {route === "report" && reportRunId && (
          <ResearchBriefView
            runId={reportRunId}
            onBack={() => setRoute("research")}
            onToast={pushToast}
          />
        )}

        {route === "settings" && (
          <SettingsView
            health={health}
            isCheckingHealth={isCheckingHealth}
            onRefreshHealth={refreshHealth}
          />
        )}
        </main>
      </div>

      {/* Right Intelligence Panel */}
      {rightPanelOpen && (
        <div className="hidden xl:flex">
          <RightIntelligencePanel
            open={rightPanelOpen}
            onToggleOpen={() => setRightPanelOpen(false)}
            activeRoute={route}
            selectedRun={activeRun}
            selectedAnswer={selectedAnswer}
            inspectedEvidence={inspectedEvidence}
            inspectedFinding={inspectedFinding}
            onSelectEvidence={handleInspectEvidence}
            onSelectFinding={setInspectedFinding}
            onToggleSaveFinding={handleToggleSaveFindingFromInspector}
            onOpenDocument={handleOpenDocumentFromInspector}
            onLaunchFollowUp={handleLaunchFollowUp}
            onToast={pushToast}
          />
        </div>
      )}
      {!rightPanelOpen && (
        <RightIntelligencePanel
          open={false}
          onToggleOpen={() => setRightPanelOpen(true)}
          activeRoute={route}
          selectedRun={activeRun}
          selectedAnswer={selectedAnswer}
          inspectedEvidence={inspectedEvidence}
          inspectedFinding={inspectedFinding}
          onSelectEvidence={handleInspectEvidence}
          onSelectFinding={setInspectedFinding}
          onToggleSaveFinding={handleToggleSaveFindingFromInspector}
          onOpenDocument={handleOpenDocumentFromInspector}
          onLaunchFollowUp={handleLaunchFollowUp}
          onToast={pushToast}
        />
      )}

      {/* Mobile/Tablet overlay for Right Intelligence Panel when toggled open */}
      {rightPanelOpen && (
        <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setRightPanelOpen(false)}
          />
          <div className="relative z-50 flex h-full">
            <RightIntelligencePanel
              open={rightPanelOpen}
              onToggleOpen={() => setRightPanelOpen(false)}
              activeRoute={route}
              selectedRun={activeRun}
              selectedAnswer={selectedAnswer}
              inspectedEvidence={inspectedEvidence}
              inspectedFinding={inspectedFinding}
              onSelectEvidence={handleInspectEvidence}
              onSelectFinding={setInspectedFinding}
              onToggleSaveFinding={handleToggleSaveFindingFromInspector}
              onOpenDocument={(docId) => {
                handleOpenDocumentFromInspector(docId);
                setRightPanelOpen(false);
              }}
              onLaunchFollowUp={(q, pid) => {
                handleLaunchFollowUp(q, pid);
                setRightPanelOpen(false);
              }}
              onToast={pushToast}
            />
          </div>
        </div>
      )}

      {/* Create Research Project Modal */}
      <Dialog open={createProjOpen} onOpenChange={setCreateProjOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Research Project</DialogTitle>
            <DialogDescription>
              Organize source documents, research runs, findings, and notes in an isolated
              workspace.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3.5">
            <input
              type="text"
              value={newProjName}
              onChange={(e) => setNewProjName(e.target.value)}
              placeholder="Project name (e.g., Q4 Vector Retrieval Benchmark)"
              className="h-10 w-full rounded-md border border-[#292929] bg-[#080808] px-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
            />
            <textarea
              rows={3}
              value={newProjDesc}
              onChange={(e) => setNewProjDesc(e.target.value)}
              placeholder="Research scope and objectives..."
              className="w-full rounded-md border border-[#292929] bg-[#080808] p-3.5 text-[14px] text-[#F5F5F5] placeholder:text-[#71717A] focus:border-[#F5F5F5] focus:outline-none"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateProjOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!newProjName.trim() || isCreatingProj}
              onClick={() => void handleCreateProject()}
            >
              {isCreatingProj ? "Creating..." : "Create Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ToastViewport
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default App;
