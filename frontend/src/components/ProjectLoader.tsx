"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, getProject } from "@/lib/api";
import type { ProjectDetail } from "@/lib/types";
import { Notice } from "./ui";
import { lastSave, Workspace } from "./Workspace";

export function ProjectLoader({ id }: { id: string }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    // Al volver enseguida a un proyecto, primero termina el guardado que quedó en marcha.
    void Promise.resolve(lastSave.get(id))
      .then(() => getProject(id))
      .then(
        (loaded) => {
          if (!current) return;
          setError(null);
          setProject(loaded);
        },
        (failure: ApiError) => current && setError(failure),
      );
    return () => {
      current = false;
    };
  }, [id, attempt]);

  if (project) {
    return (
      <Workspace
        key={attempt}
        initial={project}
        onReload={() => {
          setProject(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (!error) return <p className="p-8 text-muted">Abriendo proyecto…</p>;
  const missing = error.status === 404 || error.status === 422;
  return (
    <div className="mx-auto max-w-xl p-8">
      <Notice
        action={
          missing ? (
            <Link href="/biblioteca" className="btn">
              Ir a la biblioteca
            </Link>
          ) : (
            <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Reintentar
            </button>
          )
        }
      >
        {missing ? "Este proyecto no existe o fue eliminado." : error.message}
      </Notice>
    </div>
  );
}
