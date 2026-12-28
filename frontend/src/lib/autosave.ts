import { ApiError, fitsKeepalive } from "./api";
import type { Changes, Project } from "./types";

export type SaveState =
  | { kind: "saved" }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "retrying"; message: string }
  | { kind: "conflict"; theirs: Project }
  | { kind: "failed"; message: string };

type Save = (version: number, changes: Changes) => Promise<Project>;

const DELAY = 700;
const MAX_BACKOFF = 30_000;

/**
 * Guardado automático de un proyecto. Junta los cambios seguidos en un solo envío, los manda
 * de uno en uno y nunca los descarta: si falla la conexión, los conserva y reintenta.
 */
export class Autosaver {
  private changes: Changes = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private state: SaveState = { kind: "saved" };

  constructor(
    private version: number,
    private readonly save: Save,
    private readonly onState: (state: SaveState) => void = () => {},
  ) {}

  get dirty() {
    return Object.keys(this.changes).length > 0;
  }

  /** Si un último envío al cerrar la página basta para no perder nada. */
  get safeToClose() {
    if (this.state.kind === "saved") return true;
    return this.state.kind === "pending" && fitsKeepalive(this.changes);
  }

  change(changes: Changes) {
    this.changes = { ...this.changes, ...changes };
    if (this.state.kind === "conflict") return; // Espera a que la persona elija.
    if (this.state.kind !== "retrying") this.set({ kind: "pending" });
    this.schedule(DELAY);
  }

  /** Guarda ya lo pendiente. Devuelve si todo quedó en el servidor. */
  async flush(): Promise<boolean> {
    this.clear();
    await this.enqueue(() => this.send());
    return !this.dirty;
  }

  /**
   * Ejecuta una operación que también cambia la versión del proyecto, sin que se cruce
   * con un guardado.
   */
  exclusive<T extends { project: Project }>(operation: () => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      const result = await operation();
      this.version = result.project.version;
      return result;
    });
  }

  /** Conflicto: se quedan los cambios de esta ventana. */
  keepMine() {
    if (this.state.kind !== "conflict") return;
    this.version = this.state.theirs.version;
    this.set({ kind: "pending" });
    void this.flush();
  }

  private async send() {
    if (this.state.kind === "conflict") return;
    while (this.dirty) {
      const sending = this.changes;
      this.changes = {};
      this.set({ kind: "saving" });
      try {
        this.version = (await this.save(this.version, sending)).version;
        this.failures = 0;
      } catch (error) {
        // Lo escrito mientras tanto es más reciente que lo que no se pudo enviar.
        this.changes = { ...sending, ...this.changes };
        this.fail(error);
        return;
      }
    }
    this.clear();
    this.set({ kind: "saved" });
  }

  private fail(error: unknown) {
    const status = error instanceof ApiError ? error.status : 0;
    const message = error instanceof Error ? error.message : "No se pudo guardar.";
    if (status === 409 && error instanceof ApiError && error.body.project) {
      this.set({ kind: "conflict", theirs: error.body.project as Project });
    } else if (status >= 400 && status < 500) {
      this.set({ kind: "failed", message }); // Repetir lo mismo daría el mismo error.
    } else {
      this.failures += 1;
      this.set({ kind: "retrying", message });
      this.schedule(Math.min(1000 * 2 ** this.failures, MAX_BACKOFF));
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  private schedule(delay: number) {
    this.clear();
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  private clear() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(state: SaveState) {
    this.state = state;
    this.onState(state);
  }
}
