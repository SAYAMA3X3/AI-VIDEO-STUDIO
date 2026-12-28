"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  cancelGeneration,
  createItem,
  deleteItem,
  errorText,
  generateStage,
  getGeneration,
  getProject,
  orderItems,
  saveItem,
  saveScript,
  setApproval,
} from "@/lib/api";
import type { SaverPool } from "@/lib/autosave";
import type {
  Character,
  CharacterData,
  Generation,
  Item,
  ItemKind,
  Project,
  ProjectDetail,
  Scene,
  SceneData,
  StageId,
} from "@/lib/types";

const POLL = 1500;

interface Content {
  approved: number;
  script: string;
  characters: Character[];
  scenes: Scene[];
  jobs: Partial<Record<StageId, Generation>>;
}

const contentOf = (project: ProjectDetail): Content => ({
  approved: project.approved_stages,
  script: project.script,
  characters: project.characters,
  scenes: project.scenes,
  jobs: Object.fromEntries(project.jobs.map((job) => [job.kind, job])),
});

const itemKey = (kind: ItemKind, id: string) => `${kind}/${id}`;

function watchItem<Data extends object>(pool: SaverPool, kind: ItemKind, item: Item<Data>) {
  pool.add<Data, Item<Data>>(
    itemKey(kind, item.id),
    item.version,
    (version, changes) => saveItem<Data>(kind, item.id, version, changes),
    (saved) => saved.version,
  );
}

/** Prepara el guardado del guion y de cada ficha a partir de lo que hay en el servidor. */
export function watchStages(pool: SaverPool, project: ProjectDetail) {
  pool.add<{ script: string }, Project>(
    "script",
    project.script_version,
    (version, changes) => saveScript(project.id, version, changes.script ?? ""),
    (saved) => saved.script_version,
  );
  for (const item of project.characters) watchItem<CharacterData>(pool, "characters", item);
  for (const item of project.scenes) watchItem<SceneData>(pool, "scenes", item);
}

/** Contenido de las etapas, su aprobación y sus generaciones en curso. */
export function useStages(
  initial: ProjectDetail,
  pool: SaverPool,
  onCost: (cost: number) => void,
) {
  const id = initial.id;
  const [content, setContent] = useState(() => contentOf(initial));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const known = useRef(content);
  useEffect(() => {
    known.current = content;
  }, [content]);

  const reload = useCallback(async () => {
    const project = await getProject(id);
    for (const kind of ["characters", "scenes"] as const) {
      const alive = new Set(project[kind].map((item) => item.id));
      for (const item of known.current[kind]) {
        if (!alive.has(item.id)) pool.remove(itemKey(kind, item.id));
      }
    }
    watchStages(pool, project);
    setContent(contentOf(project));
    onCost(project.cost_usd);
  }, [id, pool, onCost]);

  const running = Object.values(content.jobs).find((job) => job.status === "running")?.id;
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const poll = async () => {
      try {
        if ((await getGeneration(running)).status !== "running") await reload();
      } catch {
        // Sin conexión: la generación sigue en el servidor y se vuelve a preguntar.
      }
      if (active) timer = setTimeout(poll, POLL);
    };
    timer = setTimeout(poll, POLL);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, reload]);

  /** Guarda lo pendiente y ejecuta la acción. Devuelve si salió bien. */
  async function attempt(action: () => Promise<void>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      if (!(await pool.flush())) {
        setError("Hay cambios sin guardar. Espera a que se guarden y vuelve a intentarlo.");
        return false;
      }
      await action();
      return true;
    } catch (failure) {
      setError(errorText(failure));
      // La etapa cambió en otra ventana: se muestra cómo está ahora.
      if (failure instanceof ApiError && failure.status === 409) await reload().catch(() => {});
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    ...content,
    running: running !== undefined,
    error,
    busy,
    clearError: () => setError(null),
    flush: () => attempt(async () => {}),

    editScript(script: string) {
      setContent((all) => ({ ...all, script }));
      pool.change("script", { script });
    },

    /** `save` es falso mientras el valor no se puede guardar, como un nombre vacío. */
    editItem<Data>(kind: ItemKind, itemId: string, changes: Partial<Data>, save = true) {
      setContent((all) => ({
        ...all,
        [kind]: all[kind].map((item) =>
          item.id === itemId ? { ...item, data: { ...item.data, ...changes } } : item,
        ),
      }));
      if (save) pool.change(itemKey(kind, itemId), changes);
    },

    async addItem(kind: ItemKind): Promise<string | null> {
      let created: string | null = null;
      await attempt(async () => {
        const item = await createItem<CharacterData & SceneData>(id, kind);
        watchItem(pool, kind, item);
        setContent((all) => ({ ...all, [kind]: [...all[kind], item] }));
        created = item.id;
      });
      return created;
    },

    removeItem: (kind: ItemKind, itemId: string) =>
      attempt(async () => {
        await deleteItem(kind, itemId);
        await reload(); // Quitar un personaje también cambia sus escenas.
      }),

    moveItem: (kind: ItemKind, index: number, by: -1 | 1) =>
      attempt(async () => {
        const ids = content[kind].map((item) => item.id);
        [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
        await orderItems(id, kind, ids);
        setContent((all) => {
          const place = (item: { id: string }) => ids.indexOf(item.id);
          return { ...all, [kind]: [...all[kind]].sort((a, b) => place(a) - place(b)) };
        });
      }),

    setApproval: (stage: StageId, action: "approve" | "reopen") =>
      attempt(async () => {
        const project = await setApproval(id, stage, action);
        setContent((all) => ({ ...all, approved: project.approved_stages }));
      }),

    generate: (stage: StageId, instructions: string) =>
      attempt(async () => {
        const job = await generateStage(id, stage, instructions);
        setContent((all) => ({ ...all, jobs: { ...all.jobs, [stage]: job } }));
      }),

    async stop(stage: StageId) {
      const job = content.jobs[stage];
      if (!job) return;
      setError(null);
      try {
        await cancelGeneration(job.id);
      } catch (failure) {
        setError(errorText(failure));
      }
    },
  };
}

export type Stages = ReturnType<typeof useStages>;
