import { useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderKanban,
  History,
  LayoutDashboard,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { HealthResponse, ProjectItem } from "@/types/api";

export type AppRoute =
  | "dashboard"
  | "research"
  | "projects"
  | "project_detail"
  | "documents"
  | "history"
  | "findings"
  | "report"
  | "settings";

interface SidebarProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  projects: ProjectItem[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenCreateProject: () => void;
  health: HealthResponse | null;
  isCheckingHealth: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onCloseMobile?: () => void;
}

export function Sidebar({
  activeRoute,
  onNavigate,
  projects,
  activeProjectId,
  onSelectProject,
  onOpenCreateProject,
  health,
  isCheckingHealth,
  collapsed,
  onToggleCollapse,
  onCloseMobile,
}: SidebarProps) {
  const [projectsExpanded, setProjectsExpanded] = useState(true);

  const navItems: Array<{ id: AppRoute; label: string; icon: typeof LayoutDashboard }> = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "research", label: "New Research", icon: Search },
    { id: "projects", label: "Research Projects", icon: FolderKanban },
    { id: "documents", label: "All Documents", icon: FileText },
    { id: "history", label: "Research History", icon: History },
    { id: "findings", label: "Saved Findings", icon: Bookmark },
  ];

  if (collapsed) {
    return (
      <aside className="flex h-full w-14 shrink-0 flex-col items-center border-r border-[#202020] bg-[#0B0B0B] py-3.5">
        <button
          type="button"
          onClick={() => onNavigate("dashboard")}
          title="Document Copilot — Research Intelligence"
          className="flex h-8 w-8 items-center justify-center rounded border border-[#292929] bg-[#F5F5F5] text-[#080808] cursor-pointer"
        >
          <FileText className="h-4 w-4" />
        </button>

        <div className="my-3.5 h-px w-8 bg-[#202020]" />

        <nav className="flex flex-1 flex-col gap-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeRoute === item.id ||
              (item.id === "projects" && activeRoute === "project_detail");
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                aria-label={item.label}
                onClick={() => onNavigate(item.id)}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-md transition-colors cursor-pointer",
                  isActive
                    ? "border border-[#292929] bg-[#1D1D1D] text-[#F5F5F5]"
                    : "text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5]"
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            title="Settings"
            aria-label="Settings"
            onClick={() => onNavigate("settings")}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-md transition-colors cursor-pointer",
              activeRoute === "settings"
                ? "border border-[#292929] bg-[#1D1D1D] text-[#F5F5F5]"
                : "text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5]"
            )}
          >
            <Settings className="h-4 w-4" />
          </button>

          <button
            type="button"
            title="Expand sidebar"
            aria-label="Expand sidebar"
            onClick={onToggleCollapse}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full w-[244px] shrink-0 flex-col border-r border-[#202020] bg-[#0B0B0B]">
      {/* Brand header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#202020] px-4">
        <button
          type="button"
          onClick={() => onNavigate("dashboard")}
          className="flex min-w-0 items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#292929] bg-[#F5F5F5] text-[#080808]">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold tracking-tight text-[#F5F5F5]">
              Document Copilot
            </p>
            <p className="truncate text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
              Research Intelligence
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1">
          {onCloseMobile ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="lg:hidden"
            >
              <X className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden lg:inline-flex"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Workspace Navigation */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        <nav aria-label="Workspace navigation" className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeRoute === item.id ||
              (item.id === "projects" && activeRoute === "project_detail");

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile?.();
                }}
                className={cn(
                  "flex min-h-[42px] w-full items-center gap-3 rounded-md px-3.5 py-2.5 text-[14px] font-medium transition-colors cursor-pointer",
                  isActive
                    ? "border border-[#292929] bg-[#1D1D1D] text-[#F5F5F5]"
                    : "border border-transparent text-[#A1A1AA] hover:bg-[#242424] hover:text-[#F5F5F5]"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive ? "text-[#F5F5F5]" : "text-[#71717A]"
                  )}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <Separator />

        {/* Project Navigation */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1.5">
            <button
              type="button"
              onClick={() => setProjectsExpanded((prev) => !prev)}
              className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-[#71717A] hover:text-[#F5F5F5] cursor-pointer"
            >
              {projectsExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>Projects ({projects.length})</span>
            </button>

            <button
              type="button"
              onClick={onOpenCreateProject}
              title="Create research project"
              aria-label="Create research project"
              className="rounded p-1 text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {projectsExpanded && (
            <div className="space-y-1">
              {projects.length === 0 ? (
                <p className="px-2.5 py-2 text-[13px] text-[#71717A]">No projects yet.</p>
              ) : (
                projects.map((project) => {
                  const isActive = project.id === activeProjectId;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => {
                        onSelectProject(project.id);
                        onCloseMobile?.();
                      }}
                      className={cn(
                        "flex min-h-[36px] w-full items-center justify-between gap-2 rounded-md px-3 py-1.5 text-left text-[13px] transition-colors cursor-pointer",
                        isActive
                          ? "border border-[#292929] bg-[#171717] font-medium text-[#F5F5F5]"
                          : "border border-transparent text-[#A1A1AA] hover:bg-[#242424] hover:text-[#F5F5F5]"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            isActive ? "bg-[#F5F5F5]" : "bg-[#71717A]"
                          )}
                        />
                        <span title={project.name} className="truncate">
                          {project.name}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[12px] text-[#71717A]">
                        {project.document_count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Navigation & System Status */}
      <div className="border-t border-[#202020] px-3 py-3">
        <button
          type="button"
          onClick={() => {
            onNavigate("settings");
            onCloseMobile?.();
          }}
          className={cn(
            "flex min-h-[38px] w-full items-center justify-between rounded-md px-3 py-2 text-[14px] font-medium transition-colors cursor-pointer",
            activeRoute === "settings"
              ? "border border-[#292929] bg-[#1D1D1D] text-[#F5F5F5]"
              : "border border-transparent text-[#A1A1AA] hover:bg-[#242424] hover:text-[#F5F5F5]"
          )}
        >
          <span className="flex items-center gap-2.5">
            <Settings className="h-4 w-4 text-[#71717A]" />
            <span>Settings</span>
          </span>
          <span className="flex items-center gap-1.5 text-[12px] text-[#A1A1AA]">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                health?.status === "ok" ? "bg-[#F5F5F5]" : "bg-[#71717A]"
              )}
            />
            <span>
              {health?.status === "ok"
                ? "Online"
                : isCheckingHealth && !health
                  ? "Checking"
                  : "Offline"}
            </span>
          </span>
        </button>
      </div>
    </aside>
  );
}
