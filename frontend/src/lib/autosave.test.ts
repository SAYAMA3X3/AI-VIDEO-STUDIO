import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "./api";
import { Autosaver, SaverPool, type SaveState } from "./autosave";
import type { Changes, Project } from "./types";

const project = (version: number, extra: Partial<Project> = {}) =>
  ({ version, ...extra }) as Project;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(save: (version: number, changes: Partial<Changes>) => Promise<Project>) {
  const states: SaveState["kind"][] = [];
  const spy = vi.fn(save);
  const saver = new Autosaver(1, spy, (saved) => saved.version, (state) => states.push(state.kind));
  return { saver, save: spy, states };
}

test("junta los cambios seguidos en un solo guardado", async () => {
  const { saver, save, states } = setup(async (version) => project(version + 1));
  saver.change({ title: "A" });
  saver.change({ title: "Ab" });
  saver.change({ draft: "INT." });
  await vi.advanceTimersByTimeAsync(700);
  expect(save.mock.calls).toEqual([[1, { title: "Ab", draft: "INT." }]]);
  expect(states.at(-1)).toBe("saved");
});

test("lo escrito durante un guardado se envía después con la versión nueva", async () => {
  let release = () => {};
  const { saver, save } = setup(async (version) => {
    if (version === 1) await new Promise<void>((resolve) => (release = resolve));
    return project(version + 1);
  });
  saver.change({ title: "A" });
  await vi.advanceTimersByTimeAsync(700);
  saver.change({ title: "B" });
  release();
  await vi.advanceTimersByTimeAsync(700);
  expect(save.mock.calls).toEqual([
    [1, { title: "A" }],
    [2, { title: "B" }],
  ]);
});

test("sin conexión conserva los cambios y reintenta", async () => {
  let online = false;
  const { saver, save, states } = setup(async (version) => {
    if (!online) throw new ApiError("Sin conexión", 0);
    return project(version + 1);
  });
  saver.change({ title: "A" });
  await vi.advanceTimersByTimeAsync(700);
  expect(states.at(-1)).toBe("retrying");
  expect(saver.dirty).toBe(true);
  online = true;
  await vi.advanceTimersByTimeAsync(2000);
  expect(save).toHaveBeenLastCalledWith(1, { title: "A" });
  expect(states.at(-1)).toBe("saved");
});

test("un conflicto espera la decisión y puede conservar lo propio", async () => {
  const { saver, save, states } = setup(async (version) => {
    if (version === 1) throw new ApiError("Cambió", 409, { current: project(7) });
    return project(version + 1);
  });
  saver.change({ title: "A" });
  await vi.advanceTimersByTimeAsync(700);
  expect(states.at(-1)).toBe("conflict");
  saver.change({ title: "B" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(save).toHaveBeenCalledTimes(1);
  saver.keepMine();
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenLastCalledWith(7, { title: "B" });
  expect(states.at(-1)).toBe("saved");
});

test("un envío al asistente no se cruza con un guardado", async () => {
  const { saver, save } = setup(async (version) => project(version + 1));
  let release = () => {};
  const sending = saver.exclusive(async () => {
    await new Promise<void>((resolve) => (release = resolve));
    return { project: project(5) };
  }, (result) => result.project);
  saver.change({ draft: "x" });
  await vi.advanceTimersByTimeAsync(700);
  expect(save).not.toHaveBeenCalled();
  release();
  await sending;
  await vi.advanceTimersByTimeAsync(0);
  expect(save).toHaveBeenCalledWith(5, { draft: "x" });
});

test("varios guardados se muestran como uno y avisan de lo más urgente", async () => {
  const states: SaveState["kind"][] = [];
  const pool = new SaverPool((state) => states.push(state.kind));
  let online = false;
  pool.add("project", 1, async (version) => project(version + 1), (saved) => saved.version);
  pool.add(
    "script",
    1,
    async (version) => {
      if (!online) throw new ApiError("Sin conexión", 0);
      return project(version + 1);
    },
    (saved) => saved.version,
  );
  pool.change("project", { title: "A" });
  pool.change("script", { script: "x" });
  expect(await pool.flush()).toBe(false);
  expect(states.at(-1)).toBe("retrying");
  expect(pool.safeToClose).toBe(false);
  online = true;
  expect(await pool.flush()).toBe(true);
  expect(states.at(-1)).toBe("saved");
});

test("una ficha eliminada deja de guardarse", async () => {
  const save = vi.fn(async (version: number) => project(version + 1));
  const pool = new SaverPool();
  pool.add("item", 1, save, (saved) => saved.version);
  pool.change("item", { name: "Ana" });
  pool.remove("item");
  await vi.advanceTimersByTimeAsync(5000);
  expect(save).not.toHaveBeenCalled();
  expect(pool.dirty).toBe(false);
});
