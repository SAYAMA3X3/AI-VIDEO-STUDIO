"use client";

import { ArrowUp, ImagePlus, LoaderCircle, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { assetUrl } from "@/lib/api";
import type { Asset } from "@/lib/types";

export function Composer({
  value,
  onChange,
  pending,
  uploading,
  sending,
  streaming,
  configured,
  onSend,
  onStop,
  onAttach,
  onRemove,
}: {
  value: string;
  onChange: (value: string) => void;
  pending: Asset[];
  uploading: boolean;
  sending: boolean;
  streaming: boolean;
  configured: boolean;
  onSend: () => void;
  onStop: () => void;
  onAttach: (files: File[]) => void;
  onRemove: (asset: Asset) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const [dragging, setDragging] = useState(false);
  const ready = configured && !sending && !streaming && !uploading && value.trim().length > 0;

  // El campo crece con el texto hasta un tope.
  useEffect(() => {
    const element = text.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [value]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer.files.length) onAttach([...event.dataTransfer.files]);
      }}
      className={`rounded-lg border bg-panel p-2 transition-colors focus-within:border-gold/70 ${
        dragging ? "border-gold" : "border-line"
      }`}
    >
      {(pending.length > 0 || uploading) && (
        <ul className="flex flex-wrap gap-2 p-1 pb-2">
          {pending.map((asset) => (
            <li key={asset.id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={assetUrl(asset.id)}
                alt={asset.filename}
                className="size-16 rounded object-cover"
              />
              <button
                type="button"
                onClick={() => onRemove(asset)}
                disabled={sending}
                aria-label={`Quitar ${asset.filename}`}
                className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border border-line bg-raised text-ink hover:bg-line"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
          {uploading && (
            <li className="flex size-16 items-center justify-center rounded bg-raised">
              <LoaderCircle className="size-5 animate-spin text-gold" aria-hidden />
              <span className="sr-only">Subiendo imagen</span>
            </li>
          )}
        </ul>
      )}
      <div className="flex items-end gap-1">
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(event) => {
            onAttach([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={sending}
          aria-label="Adjuntar imágenes de referencia"
          title="Adjuntar imágenes de referencia"
          className="btn btn-icon border-transparent"
        >
          <ImagePlus className="size-5" aria-hidden />
        </button>
        <textarea
          ref={text}
          rows={1}
          value={value}
          maxLength={20000}
          readOnly={sending}
          onChange={(event) => onChange(event.target.value)}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (!files.length) return;
            event.preventDefault();
            onAttach(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (ready) onSend();
            }
          }}
          aria-label="Mensaje para el asistente"
          placeholder="Escribe una instrucción"
          className="min-h-10 flex-1 resize-none bg-transparent px-2 py-2 outline-none placeholder:text-muted"
        />
        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Detener la respuesta"
            title="Detener la respuesta"
            className="btn btn-icon"
          >
            <Square className="size-4 fill-current" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!ready}
            aria-label="Enviar"
            title="Enviar"
            className="btn btn-gold btn-icon"
          >
            {sending ? (
              <LoaderCircle className="size-5 animate-spin" aria-hidden />
            ) : (
              <ArrowUp className="size-5" aria-hidden />
            )}
          </button>
        )}
      </div>
    </form>
  );
}
