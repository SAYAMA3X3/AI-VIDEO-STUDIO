"use client";

import { ACCENTS, ASPECTS, duration, frameSize, GENRES, LOOKS } from "@/lib/format";
import { assetUrl } from "@/lib/api";
import type { AspectRatio, Asset, Parameters } from "@/lib/types";

export type PanelTab = "parameters" | "script";

export function ProductionPanel({
  tab,
  onTab,
  parameters,
  onParameters,
  script,
  onScript,
  assets,
  selected,
  onSelect,
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  parameters: Parameters;
  onParameters: (parameters: Parameters) => void;
  script: string;
  onScript: (script: string) => void;
  assets: Asset[];
  selected: Asset | null;
  onSelect: (asset: Asset) => void;
}) {
  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col">
      <Monitor parameters={parameters} asset={selected} />
      {assets.length > 1 && (
        <ul aria-label="Referencias del proyecto" className="flex gap-2 overflow-x-auto px-4 pb-4">
          {assets.map((asset) => (
            <li key={asset.id} className="shrink-0 p-0.5">
              <button
                type="button"
                onClick={() => onSelect(asset)}
                aria-label={`Ver ${asset.filename}`}
                aria-pressed={asset.id === selected?.id}
                className={`block overflow-hidden rounded border-2 ${
                  asset.id === selected?.id ? "border-silver" : "border-transparent"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={assetUrl(asset.id)} alt="" className="size-13 object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-1 border-b border-line px-4">
        {(
          [
            ["parameters", "Parámetros"],
            ["script", "Guion"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => onTab(value)}
            className={`-mb-px min-h-11 border-b-2 px-3 text-sm font-medium transition-colors ${
              tab === value
                ? "border-silver text-ink"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "parameters" ? (
        <ParametersForm value={parameters} onChange={onParameters} />
      ) : (
        <div className="flex flex-1 flex-col p-4">
          <label htmlFor="script" className="sr-only">
            Guion
          </label>
          <textarea
            id="script"
            value={script}
            maxLength={500000}
            onChange={(event) => onScript(event.target.value)}
            placeholder="Escribe aquí el guion o trae una respuesta del asistente con «Usar como guion»."
            className="min-h-96 flex-1 resize-none rounded-md bg-paper p-4 font-script leading-relaxed text-on-gold placeholder:text-on-gold/70"
          />
          <p className="mt-2 text-sm text-muted">
            El asistente tiene en cuenta este guion en cada respuesta.
          </p>
        </div>
      )}
    </div>
  );
}

/** Visor con la proporción elegida: muestra cómo queda encuadrada la referencia. */
function Monitor({ parameters, asset }: { parameters: Parameters; asset: Asset | null }) {
  const { css } = ASPECTS[parameters.aspect_ratio];
  const corner = "absolute size-4 border-silver";
  return (
    <figure className="p-4">
      <div className="flex h-60 items-center justify-center rounded-md bg-graphite p-4">
        <div
          className="relative max-w-full transition-all duration-300"
          style={{
            aspectRatio: css,
            ...(parameters.aspect_ratio === "16:9" ? { width: "100%" } : { height: "100%" }),
            maxHeight: "100%",
          }}
        >
          {asset ? (
            <a href={assetUrl(asset.id)} target="_blank" rel="noreferrer" title="Abrir original">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={assetUrl(asset.id)}
                alt={asset.filename}
                className="absolute inset-0 size-full object-cover"
              />
            </a>
          ) : (
            <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-balance text-muted">
              Adjunta una referencia para ver su encuadre
            </p>
          )}
          <div aria-hidden className="pointer-events-none absolute -inset-1.5">
            <span className={`${corner} top-0 left-0 border-t-2 border-l-2`} />
            <span className={`${corner} top-0 right-0 border-t-2 border-r-2`} />
            <span className={`${corner} bottom-0 left-0 border-b-2 border-l-2`} />
            <span className={`${corner} right-0 bottom-0 border-r-2 border-b-2`} />
          </div>
        </div>
      </div>
      <figcaption className="mt-2 flex justify-between gap-3 text-sm text-muted tabular-nums">
        <span className="truncate">{asset ? asset.filename : "Sin referencias"}</span>
        <span className="shrink-0">
          {frameSize(parameters)}, {duration(parameters.duration_seconds)}
        </span>
      </figcaption>
    </figure>
  );
}

function ParametersForm({
  value,
  onChange,
}: {
  value: Parameters;
  onChange: (value: Parameters) => void;
}) {
  return (
    <div className="space-y-6 p-4 pb-8">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-silver">Formato</legend>
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(ASPECTS) as AspectRatio[]).map((ratio) => {
            const active = value.aspect_ratio === ratio;
            return (
              <label
                key={ratio}
                title={ASPECTS[ratio].hint}
                className={`flex cursor-pointer flex-col items-center gap-2 rounded-md border px-2 py-3 text-center text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-gold ${
                  active ? "border-silver bg-raised" : "border-line hover:border-muted"
                }`}
              >
                <input
                  type="radio"
                  name="aspect"
                  className="sr-only"
                  checked={active}
                  onChange={() => onChange({ ...value, aspect_ratio: ratio })}
                />
                <span className="flex h-8 items-center" aria-hidden>
                  <span
                    className={`block border-2 ${active ? "border-silver" : "border-muted"}`}
                    style={{
                      aspectRatio: ASPECTS[ratio].css,
                      height: ratio === "9:16" ? 32 : ratio === "1:1" ? 26 : 20,
                    }}
                  />
                </span>
                <span>
                  {ASPECTS[ratio].label}
                  <span className="block text-muted">{ratio}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div>
        <div className="mb-2 flex justify-between text-sm">
          <label htmlFor="duration" className="font-medium text-silver">
            Duración
          </label>
          <output htmlFor="duration" className="tabular-nums">
            {duration(value.duration_seconds)} min
          </output>
        </div>
        <input
          id="duration"
          type="range"
          min={15}
          max={300}
          step={15}
          value={value.duration_seconds}
          onChange={(event) => onChange({ ...value, duration_seconds: Number(event.target.value) })}
          className="w-full accent-silver"
        />
        <div className="flex justify-between text-sm text-muted tabular-nums" aria-hidden>
          <span>0:15</span>
          <span>5:00</span>
        </div>
      </div>

      <Choice
        id="genre"
        label="Género"
        options={GENRES}
        value={value.genre}
        onChange={(genre) => onChange({ ...value, genre })}
      />
      <Choice
        id="look"
        label="Estilo visual"
        options={LOOKS}
        value={value.look}
        onChange={(look) => onChange({ ...value, look })}
      />
      <Choice
        id="accent"
        label="Acento de los diálogos"
        options={ACCENTS}
        value={value.accent}
        onChange={(accent) => onChange({ ...value, accent })}
      />
      <Choice
        id="resolution"
        label="Resolución de entrega"
        options={{ "1080p": "Full HD (1080p)", "2160p": "4K UHD (2160p)" }}
        value={value.resolution}
        onChange={(resolution) => onChange({ ...value, resolution })}
      />
      <p className="text-sm text-muted">
        El asistente escribe el guion y las escenas a partir de estos parámetros.
      </p>
    </div>
  );
}

function Choice<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-silver">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="field"
      >
        {(Object.entries(options) as [T, string][]).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}
