import { ApiError, fitsKeepalive } from "./api";
export type SaveState =
  | { kind: "saved" }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "retrying"; message: string }
  | { kind: "conflict"; version: number }
  | { kind: "failed"; message: string };

const DELAY = 700;
const MAX_BACKOFF = 30_000;

/**
 * Guardado automático de algo con versión: el proyecto, su guion o una ficha. Junta los cambios seguidos en un solo envío, los manda
 * de uno en uno y nunca los descarta: si falla la conexión, los conserva y reintenta.
 */
export class Autosaver<Changes extends object, Saved> {
  private changes: Partial<Changes> = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private state: SaveState = { kind: "saved" };

  constructor(
    private version: number,
    private readonly save: (version: number, changes: Partial<Changes>) => Promise<Saved>,
    private readonly versionOf: (saved: Saved) => number,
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

  change(changes: Partial<Changes>) {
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
  exclusive<T>(operation: () => Promise<T>, savedIn: (result: T) => Saved): Promise<T> {
    return this.enqueue(async () => {
      const result = await operation();
      this.version = this.versionOf(savedIn(result));
      return result;
    });
  }

  /** Olvida lo pendiente: lo que guardaba ya no existe o se volvió a cargar. */
  discard() {
    this.clear();
    this.changes = {};
  }

  /** Conflicto: se quedan los cambios de esta ventana. */
  keepMine() {
    if (this.state.kind !== "conflict") return;
    this.version = this.state.version;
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
        this.version = this.versionOf(await this.save(this.version, sending));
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
    if (status === 409 && error instanceof ApiError && error.body.current) {
      this.set({ kind: "conflict", version: this.versionOf(error.body.current as Saved) });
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

/** Lo más urgente primero: es lo que se muestra cuando hay varios guardados a la vez. */
const PRIORITY: SaveState["kind"][] = [
  "conflict",
  "failed",
  "retrying",
  "saving",
  "pending",
  "saved",
];

/** Reúne los guardados de un proyecto para tratarlos como uno solo. */
export class SaverPool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cada guardado tiene su tipo.
  private savers = new Map<string, Autosaver<any, any>>();
  private states = new Map<string, SaveState>();

  constructor(private readonly onState: (state: SaveState) => void = () => {}) {}

  /** Crea un guardado, o sustituye al que hubiera con esa clave. */
  add<Changes extends object, Saved>(
    key: string,
    version: number,
    save: (version: number, changes: Partial<Changes>) => Promise<Saved>,
    versionOf: (saved: Saved) => number,
  ) {
    this.savers.get(key)?.discard();
    const saver: Autosaver<Changes, Saved> = new Autosaver(version, save, versionOf, (state) => {
      if (this.savers.get(key) !== saver) return;
      this.states.set(key, state);
      this.report();
    });
    this.savers.set(key, saver);
    this.states.delete(key);
    return saver;
  }

  remove(key: string) {
    this.savers.get(key)?.discard();
    this.savers.delete(key);
    this.states.delete(key);
    this.report();
  }

  change(key: string, changes: object) {
    this.savers.get(key)?.change(changes);
  }

  get dirty() {
    return this.all.some((saver) => saver.dirty);
  }

  get safeToClose() {
    return this.all.every((saver) => saver.safeToClose);
  }

  async flush(): Promise<boolean> {
    return (await Promise.all(this.all.map((saver) => saver.flush()))).every(Boolean);
  }

  keepMine() {
    for (const saver of this.all) saver.keepMine();
  }

  private get all() {
    return [...this.savers.values()];
  }

  private report() {
    const states = [...this.states.values()];
    for (const kind of PRIORITY) {
      const state = states.find((item) => item.kind === kind);
      if (state) return this.onState(state);
    }
    this.onState({ kind: "saved" });
  }
}
