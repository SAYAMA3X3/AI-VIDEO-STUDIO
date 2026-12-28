import type { Asset, Changes, Message, Project, ProjectDetail } from "./types";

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

export const saveProject = (id: string, version: number, changes: Changes) =>
  api<Project>(
    `/projects/${id}`,
    json("PATCH", { version, ...changes }, { keepalive: fitsKeepalive(changes) }),
  );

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
