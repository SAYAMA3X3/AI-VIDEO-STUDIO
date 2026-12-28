import type {
  Asset,
  Changes,
  Generation,
  Item,
  ItemKind,
  Message,
  Project,
  ProjectDetail,
  StageId,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 cuando no se pudo llegar al servidor. */
    readonly status: number,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError("No hay conexión con el servidor del estudio.", 0);
  }
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // La web responde con texto plano cuando el servidor está apagado.
  }
  if (!response.ok) {
    const details = (body ?? {}) as Record<string, unknown>;
    const message =
      typeof details.detail === "string"
        ? details.detail
        : "El servidor del estudio no responde. Comprueba que esté en marcha.";
    throw new ApiError(message, response.status, details);
  }
  return body as T;
}

/** Tamaño hasta el que el navegador termina un envío aunque se cierre la página (64 KB). */
const KEEPALIVE_BYTES = 60_000;

export const fitsKeepalive = (body: unknown) =>
  new Blob([JSON.stringify(body)]).size < KEEPALIVE_BYTES;

function json(method: string, body: unknown, init?: RequestInit): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...init,
  };
}

export const fetcher = <T>(path: string) => api<T>(path);

export const createProject = (body: { title?: string; draft?: string }) =>
  api<Project>("/projects", json("POST", body));

export const getProject = (id: string) => api<ProjectDetail>(`/projects/${id}`);

/** Los guardados terminan aunque se cierre la página, si caben. */
const save = <T>(path: string, body: unknown) =>
  api<T>(path, json("PATCH", body, { keepalive: fitsKeepalive(body) }));

export const saveProject = (id: string, version: number, changes: Changes) =>
  save<Project>(`/projects/${id}`, { version, ...changes });

export const saveScript = (id: string, version: number, script: string) =>
  save<Project>(`/projects/${id}/script`, { version, script });

export const saveItem = <Data>(kind: ItemKind, id: string, version: number, data: Partial<Data>) =>
  save<Item<Data>>(`/${kind}/${id}`, { version, data });

export const createItem = <Data>(projectId: string, kind: ItemKind) =>
  api<Item<Data>>(`/projects/${projectId}/${kind}`, { method: "POST" });

export const deleteItem = (kind: ItemKind, id: string) =>
  api<null>(`/${kind}/${id}`, { method: "DELETE" });

export const orderItems = (projectId: string, kind: ItemKind, ids: string[]) =>
  api<null>(`/projects/${projectId}/${kind}/order`, json("PUT", { ids }));

export const setApproval = (projectId: string, stage: StageId, action: "approve" | "reopen") =>
  api<Project>(`/projects/${projectId}/stages/${stage}/${action}`, { method: "POST" });

export const generateStage = (projectId: string, stage: StageId, instructions: string) =>
  api<Generation>(`/projects/${projectId}/stages/${stage}/generate`, json("POST", { instructions }));

export const getGeneration = (id: string) => api<Generation>(`/generations/${id}`);

export const cancelGeneration = (id: string) =>
  api<null>(`/generations/${id}/cancel`, { method: "POST" });

export const deleteProject = (id: string) => api<null>(`/projects/${id}`, { method: "DELETE" });

export const sendMessage = (projectId: string, content: string) =>
  api<{ project: Project; messages: Message[] }>(
    `/projects/${projectId}/messages`,
    json("POST", { content }),
  );

export const retryMessage = (id: string) =>
  api<Message>(`/messages/${id}/retry`, { method: "POST" });

export const cancelMessage = (id: string) =>
  api<null>(`/messages/${id}/cancel`, { method: "POST" });

export function uploadAsset(projectId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return api<Asset>(`/projects/${projectId}/assets`, { method: "POST", body: form });
}

export const deleteAsset = (id: string) => api<null>(`/assets/${id}`, { method: "DELETE" });

export const assetUrl = (id: string) => `/api/assets/${id}/file`;

export const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : "Ocurrió un error inesperado.";
