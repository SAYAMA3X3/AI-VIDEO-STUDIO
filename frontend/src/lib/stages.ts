import type { Generation, StageId } from "./types";

export const STAGES: { id: StageId; label: string; subject: string }[] = [
  { id: "script", label: "Guion", subject: "el guion" },
  { id: "characters", label: "Personajes", subject: "los personajes" },
  { id: "scenes", label: "Escenas", subject: "las escenas" },
];

/** Etapas que todavía no existen en la aplicación. */
export const UPCOMING = ["Imágenes", "Clips", "Videos", "Voces", "Edición", "Exportación"];

export type StageState = "locked" | "empty" | "running" | "error" | "review" | "approved";

export const stageIndex = (stage: StageId) => STAGES.findIndex((item) => item.id === stage);

export function stageState(
  stage: StageId,
  approved: number,
  hasContent: boolean,
  job: Generation | undefined,
): StageState {
  const index = stageIndex(stage);
  if (index < approved) return "approved";
  if (index > approved) return "locked";
  if (job?.status === "running") return "running";
  if (job?.status === "error") return "error";
  return hasContent ? "review" : "empty";
}
