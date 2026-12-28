import type { AspectRatio, Parameters } from "./types";

export const GENRES: Record<Parameters["genre"], string> = {
  accion: "Acción",
  drama: "Drama",
  romance: "Romance",
  suspenso: "Suspenso",
  ciencia_ficcion: "Ciencia ficción",
  documental: "Documental",
};

export const LOOKS: Record<Parameters["look"], string> = {
  cinematografico: "Cinematográfico",
  documental: "Documental",
};

export const ACCENTS: Record<Parameters["accent"], string> = {
  neutro: "Latino neutro",
  dominicano: "Dominicano",
};

export const ASPECTS: Record<AspectRatio, { label: string; hint: string; css: string }> = {
  "16:9": { label: "Horizontal", hint: "YouTube y cine", css: "16 / 9" },
  "9:16": { label: "Vertical", hint: "TikTok, Reels y Shorts", css: "9 / 16" },
  "1:1": { label: "Cuadrado", hint: "Publicaciones", css: "1 / 1" },
};

export function frameSize({ aspect_ratio, resolution }: Parameters) {
  const short = resolution === "2160p" ? 2160 : 1080;
  const long = (short * 16) / 9;
  if (aspect_ratio === "1:1") return `${short} × ${short}`;
  return aspect_ratio === "16:9" ? `${long} × ${short}` : `${short} × ${long}`;
}

export function duration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function usd(value: number) {
  if (value > 0 && value < 0.01) return "< 0,01 US$";
  return `${value.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US$`;
}

export function when(iso: string) {
  return new Date(iso).toLocaleString("es", { dateStyle: "medium", timeStyle: "short" });
}

/** Título provisional a partir de la primera línea de la idea. */
export function titleFrom(idea: string) {
  const line = idea.trim().split("\n")[0].trim();
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 30))}…`;
}
