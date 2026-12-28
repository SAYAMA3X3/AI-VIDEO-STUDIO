import asyncio
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession

from ..assistant.context import load_items
from ..assistant.jobs import stage_jobs
from ..assistant.runner import runner
from ..db import get_session
from ..models import Asset, Generation, Message, Project
from ..schemas import (
    AssetOut,
    CharacterOut,
    GenerationOut,
    MessageOut,
    ProjectCreate,
    ProjectDetail,
    ProjectOut,
    ProjectPatch,
    ProjectSummary,
    SceneOut,
)
from ..stages import STAGE_IDS
from ..storage import delete_asset_files

router = APIRouter(prefix="/api/projects", tags=["proyectos"])


async def require_project(
    project_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> Project:
    project = await session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "Este proyecto no existe o fue eliminado.")
    return project


async def project_cost(session: AsyncSession, project_id: uuid.UUID) -> float:
    total = await session.scalar(
        select(func.sum(Generation.cost_usd)).where(Generation.project_id == project_id)
    )
    return float(total or 0)


@router.get("", response_model=list[ProjectSummary])
async def list_projects(session: AsyncSession = Depends(get_session)):
    cover = (
        select(Asset.id)
        .where(Asset.project_id == Project.id)
        .order_by(Asset.created_at.desc())
        .limit(1)
        .scalar_subquery()
    )
    count = select(func.count()).where(Message.project_id == Project.id).scalar_subquery()
    cost = (
        select(func.coalesce(func.sum(Generation.cost_usd), 0))
        .where(Generation.project_id == Project.id)
        .scalar_subquery()
    )
    rows = await session.execute(
        select(Project, cover, count, cost).order_by(Project.updated_at.desc())
    )
    return [
        ProjectSummary(
            id=project.id,
            title=project.title,
            parameters=project.parameters,
            updated_at=project.updated_at,
            cover_asset_id=cover_id,
            message_count=messages,
            cost_usd=float(spent),
        )
        for project, cover_id, messages, spent in rows
    ]


@router.post("", response_model=ProjectOut, status_code=201)
async def create_project(body: ProjectCreate, session: AsyncSession = Depends(get_session)):
    project = Project(
        title=body.title, draft=body.draft, parameters=body.parameters.model_dump(), script=""
    )
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return project


@router.get("/{project_id}", response_model=ProjectDetail)
async def get_project(
    project: Project = Depends(require_project), session: AsyncSession = Depends(get_session)
):
    messages = await session.scalars(
        select(Message).where(Message.project_id == project.id).order_by(Message.seq)
    )
    assets = await session.scalars(
        select(Asset).where(Asset.project_id == project.id).order_by(Asset.created_at)
    )
    characters, scenes = await load_items(session, project.id)
    jobs = await session.scalars(
        select(Generation)
        .where(Generation.project_id == project.id, Generation.kind.in_(STAGE_IDS))
        .order_by(Generation.kind, Generation.started_at.desc())
        .ext(distinct_on(Generation.kind))
    )
    return ProjectDetail(
        **ProjectOut.model_validate(project).model_dump(),
        messages=[MessageOut.model_validate(m) for m in messages],
        assets=[AssetOut.model_validate(a) for a in assets],
        characters=[CharacterOut.model_validate(c) for c in characters],
        scenes=[SceneOut.model_validate(s) for s in scenes],
        jobs=[GenerationOut.model_validate(j) for j in jobs],
        cost_usd=await project_cost(session, project.id),
    )


def conflict(current: BaseModel) -> JSONResponse:
    """La versión de partida ya no es la guardada: se devuelve la actual para poder elegir."""
    return JSONResponse(
        status_code=409,
        content={
            "detail": "El proyecto cambió en otra ventana.",
            "current": jsonable_encoder(current),
        },
    )


@router.patch("/{project_id}", response_model=ProjectOut)
async def save_project(
    body: ProjectPatch,
    project: Project = Depends(require_project),
    session: AsyncSession = Depends(get_session),
):
    changes = body.model_dump(exclude={"version"}, exclude_none=True)
    if not changes:
        return project
    saved = await session.scalar(
        update(Project)
        .where(Project.id == project.id, Project.version == body.version)
        .values(**changes, version=Project.version + 1, updated_at=func.now())
        .returning(Project)
        .execution_options(populate_existing=True)
    )
    if saved is None:
        await session.refresh(project)
        return conflict(ProjectOut.model_validate(project))
    await session.commit()
    return saved


@router.delete("/{project_id}", status_code=204)
async def delete_project(
    project: Project = Depends(require_project), session: AsyncSession = Depends(get_session)
):
    running = await session.scalars(
        select(Message.id).where(Message.project_id == project.id, Message.status == "streaming")
    )
    await runner.cancel_and_wait(list(running))
    jobs = await session.scalars(
        select(Generation.id).where(
            Generation.project_id == project.id, Generation.status == "running"
        )
    )
    await stage_jobs.cancel_and_wait(list(jobs))
    asset_ids = list(await session.scalars(select(Asset.id).where(Asset.project_id == project.id)))
    await session.delete(project)
    await session.commit()
    for asset_id in asset_ids:
        await asyncio.to_thread(delete_asset_files, asset_id)
    return Response(status_code=204)
