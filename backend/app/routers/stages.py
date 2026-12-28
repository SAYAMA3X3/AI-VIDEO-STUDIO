import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..assistant import get_assistant
from ..assistant.base import Assistant
from ..assistant.context import load_items
from ..assistant.jobs import stage_jobs
from ..assistant.stage_writer import build_request, estimate_cost, forget_characters
from ..db import get_session
from ..models import Character, Generation, Message, Project, Scene
from ..schemas import (
    CharacterData,
    CharacterOut,
    EstimateOut,
    GenerateIn,
    GenerationOut,
    ItemPatch,
    OrderIn,
    Parameters,
    ProjectOut,
    SceneData,
    SceneOut,
    ScriptPatch,
)
from ..stages import STAGE_IDS, STAGES, StageId, StageLocked, require_open, stage_index
from .projects import conflict, require_project

router = APIRouter(prefix="/api", tags=["etapas"])

ItemKind = Literal["characters", "scenes"]
MODELS: dict[str, type[Character] | type[Scene]] = {"characters": Character, "scenes": Scene}
DATA: dict[str, type[BaseModel]] = {"characters": CharacterData, "scenes": SceneData}
OUT: dict[str, type[BaseModel]] = {"characters": CharacterOut, "scenes": SceneOut}
MAX_ITEMS = {"characters": 50, "scenes": 200}


async def _running(session: AsyncSession, project_id: uuid.UUID) -> uuid.UUID | None:
    return await session.scalar(
        select(Generation.id).where(
            Generation.project_id == project_id,
            Generation.kind.in_(STAGE_IDS),
            Generation.status == "running",
        )
    )


async def _lock(session: AsyncSession, project_id: uuid.UUID) -> Project:
    """Los cambios de etapas de un proyecto pasan de uno en uno."""
    project = await session.scalar(
        select(Project)
        .where(Project.id == project_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if project is None:
        raise HTTPException(404, "Este proyecto no existe o fue eliminado.")
    return project


async def _lock_for_edit(session: AsyncSession, project_id: uuid.UUID, stage: str) -> Project:
    project = await _lock(session, project_id)
    require_open(project.approved_stages, stage)
    if await _running(session, project_id):
        raise StageLocked("El asistente está generando esta etapa.")
    return project


async def _positions(session: AsyncSession, kind: str, project_id: uuid.UUID) -> list[Any]:
    model = MODELS[kind]
    return list(
        await session.scalars(
            select(model).where(model.project_id == project_id).order_by(model.position)
        )
    )


@router.patch("/projects/{project_id}/script", response_model=ProjectOut)
async def save_script(
    project_id: uuid.UUID, body: ScriptPatch, session: AsyncSession = Depends(get_session)
):
    project = await _lock_for_edit(session, project_id, "script")
    if project.script_version != body.version:
        return conflict(ProjectOut.model_validate(project))
    project.script = body.script
    project.script_version += 1
    project.updated_at = func.now()
    await session.commit()
    await session.refresh(project)
    return project


@router.post("/projects/{project_id}/{kind}", status_code=201)
async def create_item(
    project_id: uuid.UUID, kind: ItemKind, session: AsyncSession = Depends(get_session)
):
    project = await _lock_for_edit(session, project_id, kind)
    items = await _positions(session, kind, project_id)
    if len(items) >= MAX_ITEMS[kind]:
        raise HTTPException(409, f"El máximo es {MAX_ITEMS[kind]}.")
    item = MODELS[kind](
        project_id=project_id,
        position=items[-1].position + 1 if items else 0,
        data=DATA[kind]().model_dump(mode="json"),
    )
    session.add(item)
    project.updated_at = func.now()
    await session.commit()
    return OUT[kind].model_validate(item)


async def _require_item(session: AsyncSession, kind: str, item_id: uuid.UUID) -> Character | Scene:
    item = await session.get(MODELS[kind], item_id)
    if item is None:
        raise HTTPException(404, "Esta ficha ya no existe.")
    return item


@router.patch("/{kind}/{item_id}")
async def save_item(
    kind: ItemKind,
    item_id: uuid.UUID,
    body: ItemPatch,
    session: AsyncSession = Depends(get_session),
):
    project_id = (await _require_item(session, kind, item_id)).project_id
    project = await _lock_for_edit(session, project_id, kind)
    item = await session.get(MODELS[kind], item_id, populate_existing=True)
    if item is None:
        raise HTTPException(404, "Esta ficha ya no existe.")
    if item.version != body.version:
        return conflict(OUT[kind].model_validate(item))
    try:
        data = DATA[kind].model_validate(item.data | body.data)
    except ValidationError as error:
        raise RequestValidationError(error.errors()) from error
    if isinstance(data, SceneData):
        characters, _ = await load_items(session, project_id)
        known = {c.id for c in characters}
        data.character_ids = [i for i in data.character_ids if i in known]
    item.data = data.model_dump(mode="json")
    item.version += 1
    project.updated_at = func.now()
    await session.commit()
    return OUT[kind].model_validate(item)


@router.delete("/{kind}/{item_id}", status_code=204)
async def delete_item(
    kind: ItemKind, item_id: uuid.UUID, session: AsyncSession = Depends(get_session)
):
    item = await _require_item(session, kind, item_id)
    project = await _lock_for_edit(session, item.project_id, kind)
    await session.delete(item)
    if kind == "characters":
        characters, scenes = await load_items(session, project.id)
        kept = {str(c.id) for c in characters if c.id != item_id}
        for scene in scenes:
            forget_characters(scene, kept)
    project.updated_at = func.now()
    await session.commit()
    return Response(status_code=204)


@router.put("/projects/{project_id}/{kind}/order", status_code=204)
async def reorder(
    project_id: uuid.UUID,
    kind: ItemKind,
    body: OrderIn,
    session: AsyncSession = Depends(get_session),
):
    project = await _lock_for_edit(session, project_id, kind)
    items = {item.id: item for item in await _positions(session, kind, project_id)}
    if len(body.ids) != len(items) or set(body.ids) != set(items):
        raise HTTPException(409, "La lista cambió en otra ventana. Recarga el proyecto.")
    for position, item_id in enumerate(body.ids):
        items[item_id].position = position
    project.updated_at = func.now()
    await session.commit()
    return Response(status_code=204)


@router.post("/projects/{project_id}/stages/{stage}/approve", response_model=ProjectOut)
async def approve(
    project_id: uuid.UUID, stage: StageId, session: AsyncSession = Depends(get_session)
):
    project = await _lock_for_edit(session, project_id, stage)
    if stage == "script" and not project.script.strip():
        raise HTTPException(409, "Todavía no hay guion que aprobar.")
    if stage == "scenes":
        scenes = await _positions(session, "scenes", project_id)
        if not scenes:
            raise HTTPException(409, "Todavía no hay escenas que aprobar.")
        empty = [str(n) for n, s in enumerate(scenes, 1) if not s.data["description"].strip()]
        if empty:
            raise HTTPException(409, f"Falta la descripción visual en la escena {empty[0]}.")
    project.approved_stages = stage_index(stage) + 1
    project.updated_at = func.now()
    await session.commit()
    await session.refresh(project)
    return project


@router.post("/projects/{project_id}/stages/{stage}/reopen", response_model=ProjectOut)
async def reopen(
    project_id: uuid.UUID, stage: StageId, session: AsyncSession = Depends(get_session)
):
    """Vuelve a una etapa aprobada. Las siguientes conservan su contenido, pero piden otra
    aprobación."""
    project = await _lock(session, project_id)
    if await _running(session, project_id):
        raise StageLocked("Espera a que termine la generación en curso o detenla.")
    index = stage_index(stage)
    if index >= project.approved_stages:
        raise HTTPException(409, "Esta etapa no está aprobada.")
    project.approved_stages = index
    project.updated_at = func.now()
    await session.commit()
    await session.refresh(project)
    return project


async def _require_source(session: AsyncSession, project: Project, stage: str) -> None:
    if stage != "script" or project.script.strip():
        return
    spoken = await session.scalar(
        select(Message.id).where(Message.project_id == project.id, Message.role == "user").limit(1)
    )
    if spoken is None:
        raise HTTPException(409, "Cuenta primero tu idea en la conversación.")


@router.get("/projects/{project_id}/stages/{stage}/estimate", response_model=EstimateOut)
async def estimate(
    stage: StageId,
    project: Project = Depends(require_project),
    session: AsyncSession = Depends(get_session),
    assistant: Assistant = Depends(get_assistant),
):
    request = await build_request(session, project.id, stage, "")
    seconds = Parameters.model_validate(project.parameters).duration_seconds
    cost = estimate_cost(request, stage, assistant.model, seconds)
    return EstimateOut(cost_usd=None if cost is None else float(cost))


@router.post(
    "/projects/{project_id}/stages/{stage}/generate",
    response_model=GenerationOut,
    status_code=202,
)
async def generate(
    project_id: uuid.UUID,
    stage: StageId,
    body: GenerateIn,
    session: AsyncSession = Depends(get_session),
    assistant: Assistant = Depends(get_assistant),
):
    if not assistant.configured:
        raise HTTPException(503, "El asistente no tiene una clave de API configurada.")
    project = await _lock_for_edit(session, project_id, stage)
    await _require_source(session, project, stage)
    instructions = body.instructions.strip()
    request = await build_request(session, project_id, stage, instructions)
    generation = Generation(
        project_id=project_id,
        project_title=project.title,
        kind=stage,
        provider=assistant.provider,
        model=assistant.model,
        status="running",
        prompt=f"{STAGES[stage_index(stage)].name}: {instructions or 'generar'}"[:500],
    )
    session.add(generation)
    await session.commit()
    await session.refresh(generation)
    stage_jobs.start(assistant, generation.id, project_id, stage, request)
    return generation


@router.get("/generations/{generation_id}", response_model=GenerationOut)
async def get_generation(generation_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    generation = await session.get(Generation, generation_id)
    if generation is None:
        raise HTTPException(404, "Este intento ya no existe.")
    return generation


@router.post("/generations/{generation_id}/cancel", status_code=202)
async def cancel(generation_id: uuid.UUID):
    stage_jobs.cancel(generation_id)
    return Response(status_code=202)
