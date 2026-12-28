"use client";

import { Clapperboard, History, LibraryBig, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR, { SWRConfig } from "swr";
import { fetcher } from "@/lib/api";
import type { ProjectSummary } from "@/lib/types";

const NAV = [
  { href: "/", label: "Nueva producción", icon: Plus },
  { href: "/biblioteca", label: "Biblioteca", icon: LibraryBig },
  { href: "/historial", label: "Historial", icon: History },
];

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={{ fetcher }}>
      <div className="flex h-dvh flex-col lg:flex-row">
        <Sidebar />
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </SWRConfig>
  );
}

function Sidebar() {
  const pathname = usePathname();
  const { data: projects } = useSWR<ProjectSummary[]>("/projects");

  return (
    <aside className="flex shrink-0 items-center justify-between border-b border-line bg-panel px-3 py-2 lg:w-60 lg:flex-col lg:items-stretch lg:justify-start lg:gap-6 lg:border-r lg:border-b-0 lg:py-5">
      <Link href="/" className="wide flex items-center gap-2.5 px-2 font-bold">
        <Clapperboard className="size-5 text-gold" aria-hidden />
        <span className="max-sm:sr-only">AI Video Studio</span>
      </Link>
      <nav aria-label="Principal" className="flex gap-1 lg:flex-col">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              aria-label={label}
              className={`flex min-h-10 min-w-10 items-center justify-center gap-3 rounded-md px-3 text-sm font-medium transition-colors lg:justify-start ${
                active ? "bg-raised text-gold-bright" : "text-silver hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon className="size-4.5 shrink-0" aria-hidden />
              <span className="max-md:hidden">{label}</span>
            </Link>
          );
        })}
      </nav>
      {projects && projects.length > 0 && (
        <nav aria-label="Proyectos recientes" className="hidden min-h-0 flex-col lg:flex">
          <h2 className="px-3 pb-2 text-sm text-muted">Recientes</h2>
          <ul className="min-h-0 overflow-y-auto">
            {projects.slice(0, 12).map((project) => {
              const href = `/proyecto/${project.id}`;
              const active = pathname === href;
              return (
                <li key={project.id}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`block truncate rounded-md px-3 py-2 text-sm transition-colors ${
                      active ? "bg-raised text-ink" : "text-silver hover:bg-raised hover:text-ink"
                    }`}
                  >
                    {project.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </aside>
  );
}
