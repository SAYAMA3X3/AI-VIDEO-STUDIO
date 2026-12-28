"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { errorText } from "@/lib/api";
import { usd, when } from "@/lib/format";
import type { Generation, History } from "@/lib/types";
import { Notice, Page } from "./ui";

const PAGE = 50;
const MAX = 200;

const STATUS: Record<Generation["status"], { label: string; className: string }> = {
  running: { label: "En curso", className: "text-gold-bright" },
  complete: { label: "Completada", className: "text-ok" },
  error: { label: "Con error", className: "text-danger" },
  cancelled: { label: "Detenida", className: "text-silver" },
};

export function GenerationHistory() {
  const [limit, setLimit] = useState(PAGE);
  const { data, error, isLoading, mutate } = useSWR<History>(`/generations?limit=${limit}`, {
    keepPreviousData: true,
    refreshInterval: (latest) => (latest?.items.some((i) => i.status === "running") ? 2000 : 0),
  });

  return (
    <Page
      title="Historial"
      aside={
        data &&
        data.total > 0 && (
          <div className="sm:text-right">
            <p className="text-2xl font-semibold text-gold-bright tabular-nums">
              {usd(data.total_cost_usd)}
            </p>
            <p className="text-sm text-muted">
              Gasto estimado
              {data.unreported > 0 && `, sin contar ${data.unreported} sin costo informado`}
            </p>
          </div>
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
      {isLoading && !data && <p className="text-muted">Cargando historial…</p>}
      {data?.total === 0 && (
        <p className="text-silver">
          Cada respuesta del asistente quedará registrada aquí con su estado y su costo.
        </p>
      )}
      <ul className="divide-y divide-line">
        {data?.items.map((item) => (
          <li
            key={item.id}
            className="grid gap-x-6 gap-y-1 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start"
          >
            <div className="min-w-0">
              <p className="truncate font-medium">
                {item.project_id ? (
                  <Link href={`/proyecto/${item.project_id}`} className="hover:text-gold-bright">
                    {item.project_title}
                  </Link>
                ) : (
                  <span className="text-silver">{item.project_title} (eliminado)</span>
                )}
              </p>
              <p className="truncate text-sm text-silver">{item.prompt}</p>
              {item.error && <p className="mt-1 text-sm text-danger">{item.error}</p>}
            </div>
            <div className="text-sm text-muted tabular-nums md:text-right">
              <p>
                <span className={STATUS[item.status].className}>{STATUS[item.status].label}</span>
                {item.status !== "running" && (
                  <span className="ml-3 text-ink">
                    {item.cost_usd === null ? "Costo no informado" : usd(item.cost_usd)}
                  </span>
                )}
              </p>
              <p>
                {item.model}
                {item.input_tokens !== null &&
                  `, ${(item.input_tokens + (item.output_tokens ?? 0)).toLocaleString("es")} tokens`}
              </p>
              <p>{when(item.started_at)}</p>
            </div>
          </li>
        ))}
      </ul>
      {data && data.total > data.items.length && limit < MAX && (
        <button className="btn mt-4" onClick={() => setLimit((n) => Math.min(n + PAGE, MAX))}>
          Ver más
        </button>
      )}
    </Page>
  );
}
