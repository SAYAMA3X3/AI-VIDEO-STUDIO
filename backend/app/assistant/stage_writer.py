"""Genera una etapa completa con el asistente: arma la petición y guarda el resultado."""

import uuid
from decimal import Decimal
from typing import Any, Literal

from anthropic import transform_schema
from pydantic import BaseModel, Field, ValidationError, create_model
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Character, Project, Scene
from ..schemas import CharacterData, Parameters, SceneData
from ..stages import require_open
from .base import AssistantError, AssistantRequest, Turn
from .context import describe, load_items, load_turns
from .pricing import cost_usd

SCRIPT_PROMPT = """\
Escribe ahora el guion completo del proyecto a partir de nuestra conversación y de la ficha.

- Numera las escenas. Cada una lleva encabezado con lugar y momento, su duración en segundos, \
la acción y los diálogos.
- Ninguna escena pasa de 10 segundos, para que quepa en un solo clip, y todas juntas suman \
exactamente la duración del proyecto.
- Los diálogos deben poder decirse con naturalidad en el tiempo de su escena.
- Si ya hay un guion guardado, conserva lo que funciona y mejóralo.
- Responde solo con el guion, sin comentarios antes ni después."""

CHARACTERS_PROMPT = """\
Crea ahora las fichas de todos los personajes del guion guardado, por orden de importancia.

- Todos son ficticios y no se parecen a personas reales.
- `identity` es una frase fija que se repetirá palabra por palabra en cada imagen para que la \
persona no cambie: edad aparente, rostro, piel, ojos, cabello y vestuario, solo lo que se ve.
- `on_screen` es falso para quien solo se oye. En ese caso deja vacíos los campos visuales y \
describe bien la voz.
- Los rasgos, el vestuario y las expresiones deben ser concretos y visibles para una cámara.
- Si no hay personajes, por ejemplo en un documental sin protagonistas, devuelve la lista vacía."""

SCENES_PROMPT = """\
Divide ahora el guion guardado en fichas de escena, en orden. Una escena equivale a un clip.

- Cada escena dura entre 4 y 10 segundos y todas juntas suman exactamente {seconds} segundos.
- `characters` lleva los nombres de quienes se ven o se oyen, escritos como en sus fichas.
- `dialogue` recoge las frases exactas con el nombre de quien habla. Vacío si nadie habla.
- `image_prompt` describe el primer cuadro del clip en formato {ratio}. Repite palabra por \
palabra el bloque de identidad de cada personaje visible e incluye plano, lente, luz y estilo, \
sin texto ni logotipos.
- `animation_prompt` parte de esa imagen y describe solo lo que se mueve: acción, cámara y \
sincronización de labios si hay diálogo. No repite la apariencia."""

PROMPTS = {
    "script": SCRIPT_PROMPT,
    "characters": CHARACTERS_PROMPT,
    "scenes": SCENES_PROMPT,
}


class NewCharacter(BaseModel):
    name: str
    role: str = Field(description="Función en la historia, en pocas palabras")
    on_screen: bool
    age: str = Field(description="Edad aparente")
    face: str = Field(description="Rostro")
    front_view: str = Field(description="Cómo se ve de frente")
    side_view: str = Field(description="Cómo se ve de perfil")
    body: str = Field(description="Cuerpo completo: estatura, complexión y postura")
    features: str = Field(description="Rasgos físicos: piel, ojos, cabello, marcas")
    wardrobe: str = Field(description="Vestuario")
    voice: str = Field(description="Timbre, ritmo y manera de hablar")
    expressions: str = Field(description="Expresiones faciales habituales")
    identity: str = Field(description="Bloque de identidad")


class NewCharacters(BaseModel):
    characters: list[NewCharacter]


class NewScene(BaseModel):
    title: str
    duration_seconds: int
    description: str = Field(description="Descripción visual")
    characters: list[str]
    dialogue: str
    camera: str = Field(description="Movimiento de cámara")
    lighting: str = Field(description="Iluminación")
    ambience: str = Field(description="Ambiente y sonido")
    image_prompt: str
    animation_prompt: str


class NewScenes(BaseModel):
    scenes: list[NewScene]


def _scenes_model(names: list[str]) -> type[BaseModel]:
    """Limita los personajes de cada escena a los que existen en el proyecto."""
    if not names:
        return NewScenes
    allowed = Literal[tuple(dict.fromkeys(names))]  # type: ignore[valid-type]
    scene = create_model("NewScene", __base__=NewScene, characters=(list[allowed], ...))
    return create_model("NewScenes", scenes=(list[scene], ...))


def _json_schema(model: type[BaseModel]) -> dict[str, Any]:
    return transform_schema(model)


async def build_request(
    session: AsyncSession, project_id: uuid.UUID, stage: str, instructions: str
) -> AssistantRequest:
    project = await session.get_one(Project, project_id)
    characters, scenes = await load_items(session, project_id)
    parameters = Parameters.model_validate(project.parameters)
    prompt = PROMPTS[stage]
    if stage == "scenes":
        prompt = prompt.format(seconds=parameters.duration_seconds, ratio=parameters.aspect_ratio)
    exists = {
        "script": bool(project.script.strip()),
        "characters": bool(characters),
        "scenes": bool(scenes),
    }[stage]
    if exists and stage != "script":
        prompt += (
            "\n\nYa hay una versión guardada. Conserva lo que no haga falta cambiar, con los "
            "mismos nombres, y devuelve la lista completa."
        )
    if instructions:
        prompt += f"\n\nCambios que pide la persona:\n{instructions}"
    schema = None
    if stage == "characters":
        schema = _json_schema(NewCharacters)
    elif stage == "scenes":
        schema = _json_schema(_scenes_model([c.data["name"] for c in characters]))
    turns = await load_turns(session, project_id)
    turns.append(Turn("user", prompt))
    # Las escenas necesitan los personajes completos; cada etapa, su propia versión anterior.
    detailed = frozenset({"characters", stage}) if stage == "scenes" else frozenset({stage})
    return AssistantRequest(turns, describe(project, characters, scenes, detailed), schema)


def estimate_cost(
    request: AssistantRequest, stage: str, model: str, seconds: int
) -> Decimal | None:
    """Costo aproximado antes de generar: unos 3 caracteres por token y una salida típica."""
    characters = len(request.context) + sum(len(turn.text) for turn in request.turns)
    images = sum(len(turn.images) for turn in request.turns)
    scenes = max(1, round(seconds / 8))
    output = {
        "script": 3000 + 250 * scenes,
        "characters": 7000,
        "scenes": 3000 + 700 * scenes,
    }[stage]
    return cost_usd(
        model,
        input_tokens=2000 + characters // 3 + 2000 * images,
        output_tokens=output,
        cache_read=0,
        cache_write=0,
    )


async def apply_result(session: AsyncSession, project_id: uuid.UUID, stage: str, text: str) -> None:
    project = await session.scalar(
        select(Project).where(Project.id == project_id).with_for_update()
    )
    if project is None:
        return
    require_open(project.approved_stages, stage)
    try:
        if stage == "script":
            project.script = text.strip()
            project.script_version += 1
        elif stage == "characters":
            await _replace_characters(session, project, NewCharacters.model_validate_json(text))
        else:
            await _replace_scenes(session, project, NewScenes.model_validate_json(text))
    except ValidationError as error:
        raise AssistantError(
            "El modelo devolvió fichas incompletas. Inténtalo de nuevo."
        ) from error


def _key(name: str) -> str:
    return " ".join(name.split()).casefold()


def _clip(values: dict[str, Any], model: type[BaseModel]) -> dict[str, Any]:
    """Recorta los textos que excedan el máximo editable en lugar de perder toda la respuesta."""
    limits = model.model_json_schema()["properties"]
    return {
        key: value.strip()[: limits[key]["maxLength"]] if isinstance(value, str) else value
        for key, value in values.items()
    }


async def _replace_characters(session: AsyncSession, project: Project, new: NewCharacters) -> None:
    current, scenes = await load_items(session, project.id)
    by_name = {_key(c.data["name"]): c for c in current}
    kept = set()
    for position, item in enumerate(new.characters):
        data = CharacterData.model_validate(_clip(item.model_dump(), CharacterData))
        # Quien conserva el nombre conserva su identidad, y las escenas siguen apuntando a él.
        character = by_name.pop(_key(data.name), None)
        if character is None:
            character = Character(id=uuid.uuid4(), project_id=project.id, version=0)
            session.add(character)
        character.position = position
        character.data = data.model_dump(mode="json")
        character.version += 1
        kept.add(str(character.id))
    for character in current:
        if str(character.id) not in kept:
            await session.delete(character)
    for scene in scenes:
        forget_characters(scene, kept)


def forget_characters(scene: Scene, kept: set[str]) -> None:
    ids = [i for i in scene.data["character_ids"] if i in kept]
    if ids != scene.data["character_ids"]:
        scene.data = scene.data | {"character_ids": ids}
        scene.version += 1


async def _replace_scenes(session: AsyncSession, project: Project, new: NewScenes) -> None:
    if not new.scenes:
        raise AssistantError("El modelo no devolvió ninguna escena. Inténtalo de nuevo.")
    characters, _ = await load_items(session, project.id)
    ids = {_key(c.data["name"]): c.id for c in characters}
    await session.execute(delete(Scene).where(Scene.project_id == project.id))
    for position, item in enumerate(new.scenes):
        values = _clip(item.model_dump(exclude={"characters"}), SceneData)
        values["duration_seconds"] = min(max(item.duration_seconds, 1), 60)
        cast = [ids[_key(name)] for name in item.characters if _key(name) in ids]
        data = SceneData(**values, character_ids=list(dict.fromkeys(cast)))
        session.add(
            Scene(project_id=project.id, position=position, data=data.model_dump(mode="json"))
        )
