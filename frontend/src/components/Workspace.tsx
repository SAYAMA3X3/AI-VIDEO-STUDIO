"use client";

import { ClipboardCheck, MessagesSquare, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import useSWR, { mutate } from "swr";
import {
  cancelMessage,
  deleteAsset,
  errorText,
  retryMessage,
  saveProject,
  sendMessage,
  uploadAsset,
} from "@/lib/api";
import { SaverPool, type SaveState } from "@/lib/autosave";
import { usd } from "@/lib/format";
import { STAGES, stageState } from "@/lib/stages";
import type {
  Asset,
  Changes,
  Message,
  Project,
  ProjectDetail,
  StageId,
  StudioStatus,
} from "@/lib/types";
import { Composer } from "./Composer";
import { Conversation } from "./Conversation";
import { ProductionPanel } from "./ProductionPanel";
import { ReviewPane } from "./ReviewPane";
import { SaveIndicator } from "./SaveIndicator";
import { StageStrip } from "./StageStrip";
import { Dialog, KeyMissing, Notice } from "./ui";
import { useStages, watchStages } from "./useStages";

/** Último guardado de cada proyecto al salir de su pantalla. */
export const lastSave = new Map<string, Promise<unknown>>();

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function Workspace({
  initial,
  onReload,
}: {
  initial: ProjectDetail;
  onReload: () => void;
}) {
  const id = initial.id;
  const { data: status } = useSWR<StudioStatus>("/status");
  const configured = status?.assistant_configured ?? true;

  const [title, setTitle] = useState(initial.title);
  const [parameters, setParameters] = useState(initial.parameters);
  const [draft, setDraft] = useState(initial.draft);
  const [messages, setMessages] = useState(initial.messages);
  const [assets, setAssets] = useState(initial.assets);
  const [cost, setCost] = useState(initial.cost_usd);
  const [selected, setSelected] = useState<string | null>(initial.assets.at(-1)?.id ?? null);

  const [saveState, setSaveState] = useState<SaveState>({ kind: "saved" });
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [view, setView] = useState<"chat" | "review" | "production">("chat");
  const [viewed, setViewed] = useState<StageId>(
    STAGES[Math.min(initial.approved_stages, STAGES.length - 1)].id,
  );
  const [proposal, setProposal] = useState<string | null>(null);

  const [{ pool, saver }] = useState(() => {
    const pool = new SaverPool(setSaveState);
    const saver = pool.add<Changes, Project>(
      "project",
      initial.version,
      (version, changes) => saveProject(id, version, changes),
      (saved) => saved.version,
    );
    watchStages(pool, initial);
    return { pool, saver };
  });
  const stages = useStages(initial, pool, setCost);
  const hasContent: Record<StageId, boolean> = {
    script: stages.script.trim() !== "",
    characters: stages.characters.length > 0,
    scenes: stages.scenes.length > 0,
  };
  const states = Object.fromEntries(
    STAGES.map(({ id: stage }) => [
      stage,
      stageState(stage, stages.approved, hasContent[stage], stages.jobs[stage]),
    ]),
  ) as Record<StageId, ReturnType<typeof stageState>>;
  const scriptOpen = stages.approved === 0 && !stages.running;
  const streaming = messages.some((message) => message.status === "streaming");
  const pending = assets.filter((asset) => asset.message_id === null);

  function change(changes: Changes) {
    saver.change(changes);
  }

  // Se guarda en el acto al cambiar de pantalla, ocultar la pestaña o cerrarla.
  useEffect(() => {
    lastSave.delete(id);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // El navegador pide confirmación si cerrar ahora podría perder algo.
      if (!pool.safeToClose) event.preventDefault();
      if (pool.dirty) void pool.flush();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden" && pool.dirty) void pool.flush();
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("visibilitychange", hidden);
      const last = pool.flush().then(() => mutate("/projects"));
      lastSave.set(id, last);
    };
  }, [id, pool]);

  // La lista lateral muestra el título: se actualiza cuando queda guardado.
  const savedKind = saveState.kind;
  useEffect(() => {
    if (savedKind === "saved") void mutate("/projects");
  }, [savedKind]);

  const updateMessage = useCallback((message: Message) => {
    setMessages((all) => all.map((item) => (item.id === message.id ? message : item)));
  }, []);

  const streamingId = messages.find((message) => message.status === "streaming")?.id;
  useEffect(() => {
    if (!streamingId) return;
    const source = new EventSource(`/api/messages/${streamingId}/stream`);
    const setText = (next: (text: string) => string) =>
      setMessages((all) =>
        all.map((m) => (m.id === streamingId ? { ...m, content: next(m.content) } : m)),
      );
    source.addEventListener("reset", () => setText(() => ""));
    source.addEventListener("delta", (event) => {
      const { text } = JSON.parse(event.data) as { text: string };
      setText((current) => current + text);
    });
    source.addEventListener("done", (event) => {
      const result = JSON.parse(event.data) as { message: Message; cost_usd: number };
      setCost(result.cost_usd);
      if (result.message.status === "streaming") return; // Se reconecta sola.
      source.close();
      updateMessage(result.message);
    });
    return () => source.close();
  }, [streamingId, updateMessage]);

  async function send() {
    const content = draft.trim();
    if (!content || sending || streaming || uploading > 0) return;
    setSending(true);
    setError(null);
    try {
      // El asistente lee la ficha guardada, así que primero se guarda todo.
      if (!(await pool.flush())) {
        setError("No se envió el mensaje porque el proyecto aún no está guardado.");
        return;
      }
      const result = await saver.exclusive(
        () => sendMessage(id, content),
        ({ project }) => project,
      );
      setDraft("");
      setMessages((all) => [...all, ...result.messages]);
      const questionId = result.messages[0].id;
      setAssets((all) => all.map((a) => (a.message_id ? a : { ...a, message_id: questionId })));
      void mutate("/projects");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setSending(false);
    }
  }

  async function attempt(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  async function attach(files: File[]) {
    setError(null);
    const limit = status?.max_upload_mb ?? 10;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        setError(`«${file.name}» no es una imagen JPG, PNG o WebP.`);
        continue;
      }
      if (file.size > limit * 1024 * 1024) {
        setError(`«${file.name}» supera el máximo de ${limit} MB.`);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const asset = await uploadAsset(id, file);
        setAssets((all) => [...all, asset]);
        setSelected(asset.id);
      } catch (failure) {
        setError(`«${file.name}»: ${errorText(failure)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  function openStage(stage: StageId) {
    setViewed(stage);
    setView("review");
  }

  function saveAsScript(text: string) {
    stages.editScript(text);
    setProposal(null);
    openStage("script");
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
        <label className="min-w-0 flex-1 basis-32">
          <span className="sr-only">Título del proyecto</span>
          <input
            value={title}
            maxLength={160}
            onChange={(event) => {
              setTitle(event.target.value);
              if (event.target.value.trim()) change({ title: event.target.value });
            }}
            onBlur={() => {
              if (title.trim()) return;
              setTitle("Producción sin título");
              change({ title: "Producción sin título" });
            }}
            className="title -mx-2 w-full truncate rounded-md bg-transparent px-2 py-1 text-2xl hover:bg-raised"
          />
        </label>
        <span className="text-sm text-muted tabular-nums" title="Gasto estimado del proyecto">
          {usd(cost)}
        </span>
        <SaveIndicator state={saveState} onRetry={() => void pool.flush()} />
        <div className="flex w-full rounded-md border border-line p-0.5 xl:hidden">
          {(
            [
              ["chat", "Conversación", MessagesSquare],
              ["review", "Revisión", ClipboardCheck],
              ["production", "Parámetros", SlidersHorizontal],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded text-sm font-medium transition-colors ${
                view === value ? "bg-raised text-ink" : "text-silver"
              }`}
            >
              <Icon className="hidden size-4 sm:block" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </header>

      <StageStrip states={states} viewed={viewed} onView={openStage} />

      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Conversación"
          className={`min-w-0 flex-1 flex-col xl:flex ${view === "chat" ? "flex" : "hidden"}`}
        >
          <Conversation
            messages={messages}
            onRetry={(message) =>
              attempt(async () => updateMessage(await retryMessage(message.id)))
            }
            onUseAsScript={
              scriptOpen
                ? (text) => (hasContent.script ? setProposal(text) : saveAsScript(text))
                : undefined
            }
            onSelectAsset={(asset: Asset) => {
              setSelected(asset.id);
              setView("production");
            }}
            canRetry={configured && !sending}
          />
          <div className="mx-auto w-full max-w-3xl space-y-3 px-4 pb-4">
            {error && (
              <Notice
                action={
                  <button className="btn" onClick={() => setError(null)}>
                    Cerrar
                  </button>
                }
              >
                {error}
              </Notice>
            )}
            {!configured && <KeyMissing />}
            <Composer
              value={draft}
              onChange={(value) => {
                setDraft(value);
                change({ draft: value });
              }}
              pending={pending}
              uploading={uploading > 0}
              sending={sending}
              streaming={streaming}
              configured={configured}
              onSend={() => void send()}
              onStop={() =>
                streamingId &&
                void attempt(async () => {
                  await cancelMessage(streamingId);
                })
              }
              onAttach={(files) => void attach(files)}
              onRemove={(asset) =>
                void attempt(async () => {
                  await deleteAsset(asset.id);
                  setAssets((all) => all.filter((item) => item.id !== asset.id));
                })
              }
            />
          </div>
        </section>

        <section
          aria-label="Revisión de la etapa"
          className={`min-h-0 min-w-0 flex-1 border-line bg-panel xl:block xl:max-w-95 xl:border-l 2xl:max-w-115 ${
            view === "review" ? "block" : "hidden"
          }`}
        >
          <ReviewPane
            key={viewed}
            projectId={id}
            stage={viewed}
            state={states[viewed]}
            stages={stages}
            hasContent={hasContent[viewed]}
            configured={configured}
            targetSeconds={parameters.duration_seconds}
            onApproved={() => {
              const next = STAGES[STAGES.findIndex((stage) => stage.id === viewed) + 1];
              if (next) setViewed(next.id);
            }}
          />
        </section>

        <aside
          aria-label="Parámetros"
          className={`min-h-0 min-w-0 flex-1 overflow-y-auto border-line bg-panel xl:block xl:max-w-68 xl:border-l ${
            view === "production" ? "block" : "hidden"
          }`}
        >
          <ProductionPanel
            parameters={parameters}
            onParameters={(next) => {
              setParameters(next);
              change({ parameters: next });
            }}
            assets={assets}
            selected={assets.find((asset) => asset.id === selected) ?? assets.at(-1) ?? null}
            onSelect={(asset) => setSelected(asset.id)}
          />
        </aside>
      </div>

      {proposal !== null && (
        <Dialog
          title="Ya hay un guion"
          onClose={() => setProposal(null)}
          actions={
            <>
              <button className="btn" onClick={() => setProposal(null)}>
                Cancelar
              </button>
              <button
                className="btn"
                onClick={() => saveAsScript(`${stages.script.trimEnd()}\n\n${proposal}`)}
              >
                Añadir al final
              </button>
              <button className="btn btn-gold" onClick={() => saveAsScript(proposal)}>
                Reemplazar
              </button>
            </>
          }
        >
          <p>¿Quieres reemplazarlo por esta respuesta o añadirla al final?</p>
        </Dialog>
      )}

      {saveState.kind === "conflict" && (
        <Dialog
          title="El proyecto cambió en otra ventana"
          onClose={() => {}}
          actions={
            <>
              <button className="btn" onClick={onReload}>
                Cargar la otra versión
              </button>
              <button className="btn btn-gold" onClick={() => pool.keepMine()}>
                Conservar mis cambios
              </button>
            </>
          }
        >
          <p>
            Para no perder nada, elige qué hacer con lo que escribiste aquí y aún no se ha guardado.
          </p>
        </Dialog>
      )}
    </div>
  );
}
