"use client";

import { useState } from "react";
import useSWR from "swr";
import { usd } from "@/lib/format";
import { STAGES, stageIndex, type StageState } from "@/lib/stages";
import type { StageId } from "@/lib/types";
import { ItemList } from "./ItemList";
import { StageBadge } from "./StageStrip";
import { Dialog, Notice } from "./ui";
import type { Stages } from "./useStages";

/** Revisión de una etapa: su contenido editable y las decisiones de la persona. */
export function ReviewPane({
  projectId,
  stage,
  state,
  stages,
  hasContent,
  configured,
  targetSeconds,
  onApproved,
}: {
  projectId: string;
  stage: StageId;
  state: StageState;
  stages: Stages;
  hasContent: boolean;
  configured: boolean;
  targetSeconds: number;
  onApproved: () => void;
}) {
  const [dialog, setDialog] = useState<"generate" | "reopen" | null>(null);
  const { label, subject } = STAGES[stageIndex(stage)];
  const current = STAGES[Math.min(stages.approved, STAGES.length - 1)];
  const editable = state === "empty" || state === "review" || state === "error";
  const job = stages.jobs[stage];

  async function approve() {
    if (await stages.setApproval(stage, "approve")) onApproved();
  }

  const hint = {
    locked: `Se abre cuando apruebes ${current.subject}.`,
    empty: configured
      ? "Puedes generar una propuesta o escribirla tú."
      : "Sin clave del asistente puedes escribirla tú.",
    running: "Puedes seguir en la conversación o cerrar la página.",
    error: "Lo que ya había se conserva.",
    review: "Nada avanza hasta que lo apruebes.",
    approved:
      stage === "scenes"
        ? "La planificación está completa. Las imágenes llegarán en una próxima versión."
        : "Para cambiarla, reabre la etapa.",
  }[state];

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
        <h2 className="title text-xl">{label}</h2>
        <StageBadge state={state} />
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {(stages.error || (state === "error" && job?.error)) && (
          <div className="px-4 pb-2">
            <Notice
              action={
                stages.error && (
                  <button className="btn" onClick={stages.clearError}>
                    Cerrar
                  </button>
                )
              }
            >
              {stages.error ?? job?.error}
            </Notice>
          </div>
        )}
        {stage === "script" ? (
          <div className="flex flex-1 flex-col px-4 pb-4">
            <label htmlFor="script" className="sr-only">
              Guion
            </label>
            <textarea
              id="script"
              value={stages.script}
              readOnly={!editable}
              maxLength={500000}
              onChange={(event) => stages.editScript(event.target.value)}
              placeholder="Escribe aquí el guion, genéralo desde la conversación o trae una respuesta con «Usar como guion»."
              className="min-h-80 flex-1 resize-none rounded-md bg-paper p-4 font-script leading-relaxed text-on-gold placeholder:text-on-gold/70"
            />
          </div>
        ) : (
          <>
            {!hasContent && (
              <p className="px-4 pt-2 text-silver">
                {stage === "characters"
                  ? "Cada ficha fija el rostro, el cuerpo, el vestuario y la voz para que el personaje no cambie entre escenas."
                  : "Cada ficha describe un clip: qué se ve, qué se dice, la cámara, la luz y los prompts de imagen y animación."}
              </p>
            )}
            <ItemList
              key={stage}
              kind={stage}
              stages={stages}
              editable={editable}
              targetSeconds={targetSeconds}
            />
          </>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-4">
        <p className="w-full text-sm text-muted">{hint}</p>
        {state === "running" && (
          <button className="btn" onClick={() => void stages.stop(stage)}>
            Detener
          </button>
        )}
        {state === "approved" && (
          <button
            className="btn"
            disabled={stages.busy || stages.running}
            onClick={() => setDialog("reopen")}
          >
            Reabrir etapa
          </button>
        )}
        {editable && !hasContent && (
          <>
            {stage === "characters" && (
              <button className="btn" disabled={stages.busy} onClick={() => void approve()}>
                Aprobar sin personajes
              </button>
            )}
            <button
              className="btn btn-gold"
              disabled={stages.busy || !configured}
              onClick={async () => (await stages.flush()) && setDialog("generate")}
            >
              Generar {label.toLowerCase()}
            </button>
          </>
        )}
        {editable && hasContent && (
          <>
            <button
              className="btn"
              disabled={stages.busy || !configured}
              onClick={async () => (await stages.flush()) && setDialog("generate")}
            >
              Pedir cambios
            </button>
            <button
              className="btn btn-gold"
              disabled={stages.busy}
              onClick={() => void approve()}
            >
              Aprobar {label.toLowerCase()}
            </button>
          </>
        )}
      </footer>

      {dialog === "generate" && (
        <GenerateDialog
          projectId={projectId}
          stage={stage}
          replaces={hasContent}
          onClose={() => setDialog(null)}
          onGenerate={(instructions) => {
            setDialog(null);
            void stages.generate(stage, instructions);
          }}
        />
      )}
      {dialog === "reopen" && (
        <Dialog
          title={`¿Reabrir ${subject}?`}
          onClose={() => setDialog(null)}
          actions={
            <>
              <button className="btn" onClick={() => setDialog(null)}>
                Cancelar
              </button>
              <button
                className="btn btn-gold"
                onClick={() => {
                  setDialog(null);
                  void stages.setApproval(stage, "reopen");
                }}
              >
                Reabrir etapa
              </button>
            </>
          }
        >
          <p>
            Podrás editar esta etapa.
            {stage !== "scenes" &&
              " Las siguientes conservan su contenido, pero tendrás que aprobarlas otra vez."}
          </p>
        </Dialog>
      )}
    </div>
  );
}

function GenerateDialog({
  projectId,
  stage,
  replaces,
  onClose,
  onGenerate,
}: {
  projectId: string;
  stage: StageId;
  replaces: boolean;
  onClose: () => void;
  onGenerate: (instructions: string) => void;
}) {
  const [instructions, setInstructions] = useState("");
  const { label, subject } = STAGES[stageIndex(stage)];
  const { data, error } = useSWR<{ cost_usd: number | null }>(
    `/projects/${projectId}/stages/${stage}/estimate`,
    { revalidateOnFocus: false, dedupingInterval: 0 },
  );
  const cost = data?.cost_usd;
  return (
    <Dialog
      title={replaces ? `Pedir cambios en ${subject}` : `Generar ${label.toLowerCase()}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-gold"
            disabled={(!data && !error) || (replaces && !instructions.trim())}
            onClick={() => onGenerate(instructions.trim())}
          >
            {replaces ? "Generar nueva versión" : "Generar"}
          </button>
        </>
      }
    >
      <label htmlFor="instructions" className="mb-1.5 block text-sm font-medium">
        {replaces ? "Qué quieres cambiar" : "Indicaciones (opcional)"}
      </label>
      <textarea
        id="instructions"
        rows={4}
        maxLength={4000}
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
        className="field resize-none"
      />
      {replaces && (
        <p className="mt-3">
          La nueva versión reemplaza la actual, también lo que editaste a mano.
        </p>
      )}
      <p className="mt-3 tabular-nums">
        {error || cost === null
          ? "No se pudo calcular el costo de este intento."
          : cost === undefined
            ? "Calculando el costo…"
            : `Costo aproximado: ${usd(cost)}. Se cobra en tu cuenta de Anthropic.`}
      </p>
    </Dialog>
  );
}
