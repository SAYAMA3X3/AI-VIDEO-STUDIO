"use client";

import { Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { assetUrl, deleteProject, errorText } from "@/lib/api";
import { ASPECTS, duration, GENRES, usd, when } from "@/lib/format";
import type { ProjectSummary } from "@/lib/types";
import { Dialog, Notice, Page } from "./ui";

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

export function Library() {
  const { data, error, isLoading, mutate } = useSWR<ProjectSummary[]>("/projects");
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<ProjectSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const found = data?.filter((project) => plain(project.title).includes(plain(query.trim())));

  async function remove(project: ProjectSummary) {
    setBusy(true);
    setRemoveError(null);
    try {
      await deleteProject(project.id);
      setRemoving(null);
      await mutate();
    } catch (failure) {
      setRemoveError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Biblioteca"
      aside={
        data &&
        data.length > 0 && (
          <label className="relative w-full sm:w-72">
            <span className="sr-only">Buscar proyectos</span>
            <Search className="absolute top-3 left-3 size-4 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por título"
              className="field pl-9"
            />
          </label>
        )
      }
    >
      {error && !data && (
        <Notice
          action={
            <button className="btn" onClick={() => void mutate()}>
              Reintentar
            </button>
          }
        >
          {errorText(error)}
        </Notice>
      )}
      {isLoading && <p className="text-muted">Cargando proyectos…</p>}
      {data?.length === 0 && (
        <div className="space-y-4">
          <p className="text-silver">Aquí aparecerán tus producciones.</p>
          <Link href="/" className="btn btn-gold">
            <Plus className="size-4" aria-hidden />
            Nueva producción
          </Link>
        </div>
      )}
      {found?.length === 0 && query && (
        <p className="text-silver">Ningún proyecto coincide con «{query}».</p>
      )}
      <ul className="grid gap-x-5 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
        {found?.map((project) => (
          <li key={project.id} className="group relative">
            <Link href={`/proyecto/${project.id}`} className="block rounded-md">
              <div className="flex h-44 items-center justify-center rounded-md bg-panel p-4 transition-colors group-hover:bg-raised">
                <div
                  className="flex max-h-full items-center justify-center overflow-hidden border border-silver/40 text-sm text-muted"
                  style={{
                    aspectRatio: ASPECTS[project.parameters.aspect_ratio].css,
                    height: "100%",
                  }}
                >
                  {project.cover_asset_id ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={assetUrl(project.cover_asset_id)}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : (
                    project.parameters.aspect_ratio
                  )}
                </div>
              </div>
              <h2 className="mt-3 line-clamp-2 pr-10 font-semibold">{project.title}</h2>
              <p className="mt-1 text-sm text-muted">
                {GENRES[project.parameters.genre]}, {duration(project.parameters.duration_seconds)}
                {project.cost_usd > 0 && `, ${usd(project.cost_usd)}`}
              </p>
              <p className="text-sm text-muted">{when(project.updated_at)}</p>
            </Link>
            <button
              type="button"
              onClick={() => {
                setRemoveError(null);
                setRemoving(project);
              }}
              aria-label={`Eliminar «${project.title}»`}
              title="Eliminar"
              className="btn btn-icon absolute top-46 right-0 border-transparent"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {removing && (
        <Dialog
          title="Eliminar proyecto"
          onClose={() => !busy && setRemoving(null)}
          actions={
            <>
              <button className="btn" disabled={busy} onClick={() => setRemoving(null)}>
                Cancelar
              </button>
              <button
                className="btn border-danger/60 text-danger"
                disabled={busy}
                onClick={() => void remove(removing)}
              >
                {busy ? "Eliminando…" : "Eliminar proyecto"}
              </button>
            </>
          }
        >
          <p>
            Se borrarán la conversación, el guion y las imágenes de «{removing.title}». No se puede
            deshacer. El gasto registrado seguirá en el historial.
          </p>
          {removeError && <p className="mt-3 text-danger">{removeError}</p>}
        </Dialog>
      )}
    </Page>
  );
}
