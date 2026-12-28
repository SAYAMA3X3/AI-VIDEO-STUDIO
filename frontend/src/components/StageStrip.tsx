import {
  Check,
  Circle,
  CircleAlert,
  Clock,
  Eye,
  LoaderCircle,
  LockKeyhole,
  type LucideIcon,
} from "lucide-react";
import { STAGES, UPCOMING, type StageState } from "@/lib/stages";
import type { StageId } from "@/lib/types";

const STATES: Record<StageState, { label: string; Icon: LucideIcon; className: string }> = {
  locked: { label: "Bloqueada", Icon: LockKeyhole, className: "text-muted" },
  empty: { label: "Por generar", Icon: Circle, className: "text-silver" },
  running: { label: "Generando", Icon: LoaderCircle, className: "text-gold-bright" },
  error: { label: "Con error", Icon: CircleAlert, className: "text-danger" },
  review: { label: "Por revisar", Icon: Eye, className: "text-ink" },
  approved: { label: "Aprobada", Icon: Check, className: "text-gold" },
};

export function StageBadge({ state }: { state: StageState }) {
  const { label, Icon, className } = STATES[state];
  return (
    <span className={`flex items-center gap-1.5 text-sm ${className}`}>
      <Icon
        className={`size-3.5 shrink-0 ${state === "running" ? "animate-spin" : ""}`}
        aria-hidden
      />
      {label}
    </span>
  );
}

/** Las etapas de la producción en orden, con el estado de cada una. */
export function StageStrip({
  states,
  viewed,
  onView,
}: {
  states: Record<StageId, StageState>;
  viewed: StageId;
  onView: (stage: StageId) => void;
}) {
  const cell = "flex min-w-max flex-1 flex-col justify-center border-b-2 px-3 py-2 text-left whitespace-nowrap";
  return (
    <nav aria-label="Etapas de la producción" className="border-b border-line bg-[#08090a]">
      <ol className="flex overflow-x-auto">
        {STAGES.map(({ id, label }, index) => {
          const open = !["locked", "approved"].includes(states[id]);
          return (
            <li key={id} className="flex min-w-max flex-1">
              <button
                type="button"
                aria-current={open ? "step" : undefined}
                aria-pressed={viewed === id}
                onClick={() => onView(id)}
                className={`${cell} -outline-offset-2 transition-colors hover:bg-raised ${
                  viewed === id ? "border-silver bg-panel" : "border-transparent"
                }`}
              >
                <span className={`font-medium ${open ? "text-gold-bright" : ""}`}>
                  {index + 1}. {label}
                </span>
                <StageBadge state={states[id]} />
              </button>
            </li>
          );
        })}
        {UPCOMING.map((label, index) => (
          <li key={label} className={`${cell} border-transparent text-muted`}>
            <span>
              {STAGES.length + index + 1}. {label}
            </span>
            <span className="flex items-center gap-1.5 text-sm">
              <Clock className="size-3.5 shrink-0" aria-hidden />
              Próximamente
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
