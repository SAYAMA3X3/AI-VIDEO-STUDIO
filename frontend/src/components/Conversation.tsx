"use client";

import { FileText, LoaderCircle, RotateCcw } from "lucide-react";
import { memo, useEffect, useRef } from "react";
import Markdown from "react-markdown";
import { assetUrl } from "@/lib/api";
import type { Asset, Message } from "@/lib/types";

export function Conversation({
  messages,
  onRetry,
  onUseAsScript,
  onSelectAsset,
  canRetry,
}: {
  messages: Message[];
  onRetry: (message: Message) => void;
  /** Sin definir cuando el guion ya está aprobado. */
  onUseAsScript?: (text: string) => void;
  onSelectAsset: (asset: Asset) => void;
  canRetry: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const count = messages.length;

  useEffect(() => {
    following.current = true;
  }, [count]);

  // Acompaña el texto nuevo salvo que la persona haya subido a leer algo anterior.
  useEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        following.current = scrollHeight - scrollTop - clientHeight < 80;
      }}
      className="min-h-0 flex-1 overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8">
        {count === 0 && (
          <div className="max-w-md py-8">
            <h2 className="title text-2xl text-balance">Cuéntame la historia</h2>
            <p className="mt-2 text-silver">
              Describe la idea y el asistente propondrá guion, personajes y escenas según los
              parámetros del proyecto. Puedes adjuntar imágenes de referencia.
            </p>
          </div>
        )}
        {messages.map((message, index) =>
          message.role === "user" ? (
            <UserMessage key={message.id} message={message} onSelectAsset={onSelectAsset} />
          ) : (
            <article key={message.id} aria-label="Asistente" className="rise">
              <Reply text={message.content} />
              {message.status === "streaming" && (
                <p role="status" className="mt-3 flex items-center gap-2 text-sm text-gold-bright">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  {message.content ? "Escribiendo…" : "Pensando la propuesta…"}
                </p>
              )}
              {message.status === "error" && (
                <p role="alert" className="mt-3 text-sm text-danger">
                  {message.error}
                </p>
              )}
              {message.status === "cancelled" && (
                <p className="mt-3 text-sm text-muted">Respuesta detenida.</p>
              )}
              {message.status !== "streaming" && (
                <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
                  {onUseAsScript && message.content.trim() && message.status !== "error" && (
                    <button className="btn" onClick={() => onUseAsScript(message.content.trim())}>
                      <FileText className="size-4" aria-hidden />
                      Usar como guion
                    </button>
                  )}
                  {message.status !== "complete" && index === count - 1 && (
                    <button className="btn" disabled={!canRetry} onClick={() => onRetry(message)}>
                      <RotateCcw className="size-4" aria-hidden />
                      Reintentar
                    </button>
                  )}
                </div>
              )}
            </article>
          ),
        )}
      </div>
    </div>
  );
}

function UserMessage({
  message,
  onSelectAsset,
}: {
  message: Message;
  onSelectAsset: (asset: Asset) => void;
}) {
  return (
    <article
      aria-label="Tú"
      className="rise ml-auto max-w-[85%] rounded-lg bg-raised px-4 py-3 wrap-anywhere whitespace-pre-wrap"
    >
      {message.assets.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {message.assets.map((asset) => (
            <button
              key={asset.id}
              type="button"
              onClick={() => onSelectAsset(asset)}
              aria-label={`Ver ${asset.filename} en la vista previa`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={assetUrl(asset.id)} alt="" className="h-28 rounded object-cover" />
            </button>
          ))}
        </div>
      )}
      {message.content}
    </article>
  );
}

const Reply = memo(function Reply({ text }: { text: string }) {
  return (
    <div className="script">
      <Markdown
        // Sin imágenes remotas: el texto del asistente no debe provocar peticiones a otros sitios.
        disallowedElements={["img"]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});
