"use client";

import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { duration } from "@/lib/format";
import type { Character, CharacterData, ItemKind, SceneData } from "@/lib/types";
import { Dialog } from "./ui";
import type { Stages } from "./useStages";

const LONG = 4000;

export function ItemList({
  kind,
  stages,
  editable,
  targetSeconds,
}: {
  kind: ItemKind;
  stages: Stages;
  editable: boolean;
  targetSeconds: number;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);

  const rows =
    kind === "characters"
      ? stages.characters.map(({ id, data }) => ({
          id,
          name: data.name.trim() || "Sin nombre",
          detail: data.on_screen ? data.role : `Solo voz. ${data.role}`,
        }))
      : stages.scenes.map(({ id, data }) => ({
          id,
          name: data.title.trim() || "Sin título",
          detail: `${data.duration_seconds} s. ${data.description}`,
        }));
  const total = stages.scenes.reduce((sum, { data }) => sum + data.duration_seconds, 0);

  return (
    <div className="p-4">
      {kind === "scenes" && rows.length > 0 && (
        <p className="mb-3 text-sm text-silver tabular-nums">
          {rows.length === 1 ? "1 escena" : `${rows.length} escenas`}, {duration(total)} de{" "}
          {duration(targetSeconds)} min.
          {total !== targetSeconds && (
            <span className="text-gold-bright">
              {" "}
              {total > targetSeconds ? "Sobran" : "Faltan"} {Math.abs(total - targetSeconds)} s.
            </span>
          )}
        </p>
      )}
      <ol className="space-y-2">
        {rows.map((row, index) => (
          <li key={row.id} className="rounded-md border border-line bg-graphite">
            <button
              type="button"
              aria-expanded={open === row.id}
              onClick={() => setOpen(open === row.id ? null : row.id)}
              className="flex min-h-14 w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-raised"
            >
              <span className="w-5 shrink-0 text-sm text-muted tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{row.name}</span>
                <span className="block truncate text-sm text-muted">{row.detail}</span>
              </span>
              <ChevronDown
                className={`size-4 shrink-0 text-muted transition-transform ${
                  open === row.id ? "rotate-180" : ""
                }`}
                aria-hidden
              />
            </button>
            {open === row.id && (
              <div className="space-y-4 border-t border-line p-3">
                <fieldset disabled={!editable} className="space-y-4">
                  <legend className="sr-only">{row.name}</legend>
                  {kind === "characters" ? (
                    <CharacterFields
                      id={row.id}
                      data={stages.characters[index].data}
                      onChange={(changes, save) =>
                        stages.editItem<CharacterData>(kind, row.id, changes, save)
                      }
                    />
                  ) : (
                    <SceneFields
                      id={row.id}
                      data={stages.scenes[index].data}
                      characters={stages.characters}
                      onChange={(changes) => stages.editItem<SceneData>(kind, row.id, changes)}
                    />
                  )}
                </fieldset>
                {editable && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-icon"
                      disabled={index === 0 || stages.busy}
                      aria-label={`Subir ${row.name}`}
                      title="Subir"
                      onClick={() => void stages.moveItem(kind, index, -1)}
                    >
                      <ArrowUp className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      disabled={index === rows.length - 1 || stages.busy}
                      aria-label={`Bajar ${row.name}`}
                      title="Bajar"
                      onClick={() => void stages.moveItem(kind, index, 1)}
                    >
                      <ArrowDown className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn ml-auto"
                      disabled={stages.busy}
                      onClick={() => setRemoving(row)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Eliminar
                    </button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {editable && (
        <button
          type="button"
          className="btn mt-3 w-full"
          disabled={stages.busy}
          onClick={async () => {
            const created = await stages.addItem(kind);
            if (created) setOpen(created);
          }}
        >
          <Plus className="size-4" aria-hidden />
          {kind === "characters" ? "Añadir personaje" : "Añadir escena"}
        </button>
      )}
      {removing && (
        <Dialog
          title={`¿Eliminar «${removing.name}»?`}
          onClose={() => setRemoving(null)}
          actions={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancelar
              </button>
              <button
                className="btn border-danger/50 text-danger"
                onClick={() => {
                  setRemoving(null);
                  void stages.removeItem(kind, removing.id);
                }}
              >
                Eliminar
              </button>
            </>
          }
        >
          <p>
            {kind === "characters"
              ? "Se borra su ficha y deja de figurar en las escenas."
              : "Se borra la ficha de esta escena."}{" "}
            No se puede deshacer.
          </p>
        </Dialog>
      )}
    </div>
  );
}

function CharacterFields({
  id,
  data,
  onChange,
}: {
  id: string;
  data: CharacterData;
  onChange: (changes: Partial<CharacterData>, save?: boolean) => void;
}) {
  const text = (key: keyof CharacterData, label: string, hint?: string) => (
    <TextField
      id={`${id}-${key}`}
      label={label}
      hint={hint}
      value={data[key] as string}
      onChange={(value) => onChange({ [key]: value })}
    />
  );
  return (
    <>
      <LineField
        id={`${id}-name`}
        label="Nombre"
        max={120}
        value={data.name}
        onChange={(name) => onChange({ name }, name.trim() !== "")}
        onBlur={() => data.name.trim() || onChange({ name: "Personaje nuevo" })}
      />
      <LineField
        id={`${id}-role`}
        label="Papel en la historia"
        value={data.role}
        onChange={(role) => onChange({ role })}
      />
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          checked={data.on_screen}
          onChange={(event) => onChange({ on_screen: event.target.checked })}
          className="size-5 accent-silver"
        />
        Aparece en pantalla
      </label>
      {data.on_screen && (
        <>
          <LineField
            id={`${id}-age`}
            label="Edad aparente"
            value={data.age}
            onChange={(age) => onChange({ age })}
          />
          {text("face", "Rostro")}
          {text("front_view", "Vista frontal")}
          {text("side_view", "Vista lateral")}
          {text("body", "Cuerpo completo")}
          {text("features", "Rasgos físicos")}
          {text("wardrobe", "Vestuario")}
          {text("expressions", "Expresiones faciales")}
        </>
      )}
      {text("voice", "Voz")}
      {data.on_screen &&
        text(
          "identity",
          "Bloque de identidad",
          "Se repite igual en cada imagen para que el personaje no cambie.",
        )}
    </>
  );
}

function SceneFields({
  id,
  data,
  characters,
  onChange,
}: {
  id: string;
  data: SceneData;
  characters: Character[];
  onChange: (changes: Partial<SceneData>) => void;
}) {
  const text = (key: keyof SceneData, label: string, hint?: string) => (
    <TextField
      id={`${id}-${key}`}
      label={label}
      hint={hint}
      value={data[key] as string}
      onChange={(value) => onChange({ [key]: value })}
    />
  );
  return (
    <>
      <LineField
        id={`${id}-title`}
        label="Título"
        value={data.title}
        onChange={(title) => onChange({ title })}
      />
      <div>
        <label htmlFor={`${id}-duration`} className="mb-1.5 block text-sm font-medium text-silver">
          Duración
        </label>
        <select
          id={`${id}-duration`}
          value={data.duration_seconds}
          onChange={(event) => onChange({ duration_seconds: Number(event.target.value) })}
          className="field"
        >
          {Array.from({ length: 60 }, (_, n) => (
            <option key={n} value={n + 1}>
              {n + 1} s
            </option>
          ))}
        </select>
      </div>
      {text("description", "Descripción visual")}
      {characters.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-silver">Personajes</legend>
          <div className="flex flex-wrap gap-2">
            {characters.map((character) => {
              const active = data.character_ids.includes(character.id);
              return (
                <label
                  key={character.id}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm ${
                    active ? "border-silver bg-raised" : "border-line"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={() =>
                      onChange({
                        character_ids: active
                          ? data.character_ids.filter((other) => other !== character.id)
                          : [...data.character_ids, character.id],
                      })
                    }
                    className="size-4 accent-silver"
                  />
                  {character.data.name}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      {text("dialogue", "Diálogo")}
      {text("camera", "Movimiento de cámara")}
      {text("lighting", "Iluminación")}
      {text("ambience", "Ambiente")}
      {text("image_prompt", "Prompt de imagen", "Describe el primer cuadro de la escena.")}
      {text("animation_prompt", "Prompt de animación", "Describe solo lo que se mueve.")}
    </>
  );
}

function LineField({
  id,
  label,
  value,
  max = 300,
  onChange,
  onBlur,
}: {
  id: string;
  label: string;
  value: string;
  max?: number;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-silver">
        {label}
      </label>
      <input
        id={id}
        value={value}
        maxLength={max}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className="field"
      />
    </div>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-silver">
        {label}
      </label>
      <textarea
        id={id}
        rows={2}
        value={value}
        maxLength={LONG}
        aria-describedby={hint && `${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        className="field block field-sizing-content max-h-80 min-h-17 resize-none"
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
