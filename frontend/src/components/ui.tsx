"use client";

import { useEffect, useRef } from "react";

export function Dialog({
  title,
  children,
  actions,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-6 text-ink"
    >
      <h2 className="wide text-lg font-semibold">{title}</h2>
      <div className="mt-2 text-silver">{children}</div>
      <div className="mt-6 flex flex-wrap justify-end gap-2">{actions}</div>
    </dialog>
  );
}

export function Notice({
  tone = "danger",
  children,
  action,
}: {
  tone?: "danger" | "gold";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm ${
        tone === "danger" ? "border-danger/50 bg-danger/10" : "border-gold/40 bg-gold/8"
      }`}
    >
      <div className="min-w-0 flex-1 basis-56">{children}</div>
      {action}
    </div>
  );
}

export function KeyMissing() {
  return (
    <Notice tone="gold">
      El asistente necesita una clave de Anthropic en el servidor. Añade{" "}
      <code className="text-gold-bright">ANTHROPIC_API_KEY</code> al archivo{" "}
      <code className="text-gold-bright">.env</code> y reinicia el estudio. Mientras tanto, todo lo
      que escribas se guarda.
    </Notice>
  );
}

export function Page({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 lg:py-12">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <h1 className="wide text-3xl font-bold">{title}</h1>
        {aside}
      </header>
      {children}
    </div>
  );
}
