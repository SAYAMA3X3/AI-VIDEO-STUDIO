"""Lo que el asistente sabe del proyecto: la conversación y la ficha con su estado actual."""

import asyncio
import json
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Character, Message, Project, Scene
from ..schemas import CharacterData, Parameters, SceneData
from ..stages import STAGES
from ..storage import get_storage, vision_key
from .base import Turn

GENRES = {
    "accion": "acción",
    "drama": "drama",
    "romance": "romance",
    "suspenso": "suspenso",
    "ciencia_ficcion": "ciencia ficción",
    "documental": "documental",
}
LOOKS = {
    "cinematografico": "cinematográfico fotorrealista",
    "documental": "documental realista",
}
ACCENTS = {
    "neutro": "español latino neutro",
    "dominicano": "español dominicano",
}


async def load_turns(
    session: AsyncSession, project_id: uuid.UUID, before_seq: int | None = None
) -> list[Turn]:
    query = select(Message).where(Message.project_id == project_id).order_by(Message.seq)
    if before_seq is not None:
        query = query.where(Message.seq < before_seq)
    turns = []
    for message in await session.scalars(query):
        # Un intento fallido no forma parte de la conversación; uno detenido, sí.
        if message.role == "assistant" and (
            message.status not in ("complete", "cancelled") or not message.content.strip()
        ):
            continue
        images = [
            await asyncio.to_thread(get_storage().read, vision_key(asset.id))
            for asset in message.assets
        ]
        turns.append(Turn(message.role, message.content.strip(), images))  # type: ignore[arg-type]
    return turns


async def load_items(
    session: AsyncSession, project_id: uuid.UUID
) -> tuple[list[Character], list[Scene]]:
    characters = await session.scalars(
        select(Character).where(Character.project_id == project_id).order_by(Character.position)
    )
    scenes = await session.scalars(
        select(Scene).where(Scene.project_id == project_id).order_by(Scene.position)
    )
    return list(characters), list(scenes)


def describe(
    project: Project,
    characters: list[Character],
    scenes: list[Scene],
    detailed: frozenset[str] = frozenset(),
) -> str:
    """Ficha del proyecto. `detailed` indica las etapas que se incluyen con todos sus campos."""
    p = Parameters.model_validate(project.parameters)
    minutes, seconds = divmod(p.duration_seconds, 60)
    approved = [stage.name for stage in STAGES[: project.approved_stages]]
    lines = [
        "Ficha actual del proyecto",
        f"- Título: {project.title}",
        f"- Formato: {p.aspect_ratio}",
        f"- Duración total: {minutes} min {seconds:02d} s ({p.duration_seconds} segundos)",
        f"- Género: {GENRES[p.genre]}",
        f"- Estilo visual: {LOOKS[p.look]}",
        f"- Resolución de entrega: {p.resolution}",
        f"- Acento de los diálogos: {ACCENTS[p.accent]}",
        f"- Etapas aprobadas: {', '.join(approved) or 'ninguna'}",
        "",
    ]
    if project.script.strip():
        lines += ["Guion guardado en el proyecto:", "<guion>", project.script, "</guion>"]
    else:
        lines.append("Todavía no hay guion guardado en el proyecto.")

    names = {}
    if characters:
        lines += ["", "Personajes guardados:", "<personajes>"]
        for character in characters:
            data = CharacterData.model_validate(character.data)
            names[character.id] = data.name
            if "characters" in detailed:
                lines.append(data.model_dump_json())
            else:
                lines.append(f"- {data.name}: {data.identity or data.role}")
        lines.append("</personajes>")
    if scenes:
        lines += ["", "Escenas guardadas:", "<escenas>"]
        for number, scene in enumerate(scenes, 1):
            data = SceneData.model_validate(scene.data)
            if "scenes" in detailed:
                cast = [names[i] for i in data.character_ids if i in names]
                fields = data.model_dump(exclude={"character_ids"}) | {"characters": cast}
                lines.append(f"{number}. {json.dumps(fields, ensure_ascii=False)}")
            else:
                lines.append(
                    f"{number}. {data.title} ({data.duration_seconds} s): {data.description}"
                )
        lines.append("</escenas>")
    return "\n".join(lines)
