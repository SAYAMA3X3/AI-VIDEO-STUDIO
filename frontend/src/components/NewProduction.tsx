"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR, { mutate } from "swr";
import { createProject, errorText, sendMessage } from "@/lib/api";
import { titleFrom } from "@/lib/format";
import type { StudioStatus } from "@/lib/types";
import { KeyMissing, Notice } from "./ui";

export function NewProduction() {
  const router = useRouter();
  const { data: status } = useSWR<StudioStatus>("/status");
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = status?.assistant_configured ?? true;

  async function start() {
    const text = idea.trim();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const project = await createProject(text ? { title: titleFrom(text), draft: text } : {});
      if (text && configured) {
        // Si el envío falla, la idea sigue guardada como borrador del proyecto.
        await sendMessage(project.id, text).catch(() => {});
      }
      void mutate("/projects");
      router.push(`/proyecto/${project.id}`);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 px-4 py-10 sm:px-8">
      <h1 className="wide text-4xl leading-[1.05] font-bold text-balance sm:text-6xl">
        ¿Qué vamos a rodar?
      </h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
        className="rounded-lg border border-line bg-panel p-3 transition-colors focus-within:border-gold/70"
      >
        <label htmlFor="idea" className="sr-only">
          Describe tu idea
        </label>
        <textarea
          id="idea"
          value={idea}
          onChange={(event) => setIdea(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (idea.trim()) void start();
            }
          }}
          rows={4}
          maxLength={20000}
          placeholder="Una película de suspenso de tres minutos, con actores realistas, en una ciudad durante una noche lluviosa"
          className="block w-full resize-none bg-transparent p-2 text-lg outline-none placeholder:text-muted"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <p className="px-2 text-sm text-muted">
            Podrás ajustar formato, duración y género en el proyecto.
          </p>
          <button type="submit" disabled={busy} className="btn btn-gold">
            {busy ? "Creando…" : idea.trim() ? "Empezar" : "Empezar en blanco"}
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </div>
      </form>
      {error && <Notice>{error}</Notice>}
      {!configured && <KeyMissing />}
    </div>
  );
}
