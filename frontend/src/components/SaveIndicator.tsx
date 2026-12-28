import { Check, CloudAlert, LoaderCircle } from "lucide-react";
import type { SaveState } from "@/lib/autosave";

export function SaveIndicator({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state.kind === "retrying" || state.kind === "failed") {
    return (
      <button
        type="button"
        onClick={onRetry}
        title={state.message}
        className="btn border-danger/50 text-danger"
      >
        <CloudAlert className="size-4" aria-hidden />
        Sin guardar. Reintentar
      </button>
    );
  }
  const saved = state.kind === "saved";
  return (
    <span role="status" className="flex items-center gap-1.5 text-sm text-muted">
      {saved ? (
        <Check className="size-4 text-ok" aria-hidden />
      ) : (
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
      )}
      {saved ? "Guardado" : state.kind === "conflict" ? "En espera" : "Guardando…"}
    </span>
  );
}
