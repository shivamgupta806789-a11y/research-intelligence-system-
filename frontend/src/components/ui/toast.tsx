import { AlertCircle, CheckCircle2, X } from "lucide-react";

export interface ToastItem {
  id: string;
  title: string;
  variant: "default" | "error";
}

interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="flex items-start gap-3 rounded-md border border-[#292929] bg-[#111111] px-4 py-3 text-[14px] text-[#F5F5F5]"
        >
          {toast.variant === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F5F5F5]" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#A1A1AA]" />
          )}
          <span className="min-w-0 flex-1 leading-snug">{toast.title}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[#71717A] hover:bg-[#242424] hover:text-[#F5F5F5] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
