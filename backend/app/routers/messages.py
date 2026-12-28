import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..assistant import get_assistant
from ..assistant.base import Assistant
from ..assistant.runner import runner
from ..db import SessionLocal, get_session
from ..models import Asset, Generation, Message, Project
from ..schemas import MessageCreate, MessageOut, ProjectOut, SendResult
from .projects import project_cost

router = APIRouter(prefix="/api", tags=["conversación"])


async def _lock_project(session: AsyncSession, project_id: uuid.UUID) -> Project:
    """Bloquea el proyecto y comprueba que no haya otra respuesta en marcha."""
    project = await session.scalar(
        select(Project).where(Project.id == project_id).with_for_update()
    )
    if project is None:
        raise HTTPException(404, "Este proyecto no existe o fue eliminado.")
    if await session.scalar(
        select(Message.id).where(Message.project_id == project_id, Message.status == "streaming")
    ):
        raise HTTPException(409, "El asistente todavía está respondiendo.")
    return project


def _require_configured(assistant: Assistant) -> None:
    if not assistant.configured:
        raise HTTPException(503, "El asistente no tiene una clave de API configurada.")


def _generation(assistant: Assistant, project: Project, reply: Message, prompt: str) -> Generation:
    return Generation(
        project_id=project.id,
        project_title=project.title,
        message_id=reply.id,
        kind="assistant",
        provider=assistant.provider,
        model=assistant.model,
        status="running",
        prompt=prompt[:500],
    )


@router.post("/projects/{project_id}/messages", response_model=SendResult, status_code=202)
async def send_message(
    project_id: uuid.UUID,
    body: MessageCreate,
    session: AsyncSession = Depends(get_session),
    assistant: Assistant = Depends(get_assistant),
):
    _require_configured(assistant)
    project = await _lock_project(session, project_id)
    question = Message(project_id=project.id, role="user", content=body.content, status="complete")
    session.add(question)
    await session.flush()
    await session.execute(
        update(Asset)
        .where(Asset.project_id == project.id, Asset.message_id.is_(None))
        .values(message_id=question.id)
    )
    reply = Message(project_id=project.id, role="assistant", content="", status="streaming")
    session.add(reply)
    project.draft = ""
    project.version += 1
    project.updated_at = func.now()
    await session.flush()
    generation = _generation(assistant, project, reply, body.content)
    session.add(generation)
    await session.commit()
    for item in (project, question, reply):
        await session.refresh(item)
    runner.start(assistant, reply.id, generation.id)
    return SendResult(
        project=ProjectOut.model_validate(project),
        messages=[MessageOut.model_validate(question), MessageOut.model_validate(reply)],
    )


async def _require_reply(session: AsyncSession, message_id: uuid.UUID) -> Message:
    message = await session.get(Message, message_id)
    if message is None or message.role != "assistant":
        raise HTTPException(404, "Esta respuesta no existe.")
    return message


@router.post("/messages/{message_id}/retry", response_model=MessageOut, status_code=202)
async def retry_message(
    message_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    assistant: Assistant = Depends(get_assistant),
):
    _require_configured(assistant)
    reply = await _require_reply(session, message_id)
    project = await _lock_project(session, reply.project_id)
    await session.refresh(reply)
    last = await session.scalar(
        select(func.max(Message.seq)).where(Message.project_id == project.id)
    )
    if reply.seq != last or reply.status not in ("error", "cancelled"):
        raise HTTPException(409, "Solo se puede reintentar la última respuesta fallida.")
    question = await session.scalar(
        select(Message.content)
        .where(Message.project_id == project.id, Message.role == "user")
        .order_by(Message.seq.desc())
        .limit(1)
    )
    reply.content, reply.error, reply.status = "", None, "streaming"
    generation = _generation(assistant, project, reply, question or "")
    session.add(generation)
    await session.commit()
    await session.refresh(reply)
    runner.start(assistant, reply.id, generation.id)
    return reply


@router.post("/messages/{message_id}/cancel", status_code=202)
async def cancel_message(message_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await _require_reply(session, message_id)
    runner.cancel(message_id)
    return Response(status_code=202)


def _event(name: str, data: object) -> str:
    return f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.get("/messages/{message_id}/stream")
async def stream_message(message_id: uuid.UUID):
    # Sesiones propias y breves: la conexión puede durar minutos y no debe ocupar la base de datos.
    async with SessionLocal() as session:
        await _require_reply(session, message_id)

    async def events() -> AsyncIterator[str]:
        # Cada conexión empieza de cero: el navegador descarta el texto que ya tenía.
        yield _event("reset", {})
        async for chunk in runner.follow(message_id):
            yield ": en espera\n\n" if chunk is None else _event("delta", {"text": chunk})
        async with SessionLocal() as session:
            message = await session.get(Message, message_id)
            if message is None:
                return
            yield _event(
                "done",
                {
                    "message": MessageOut.model_validate(message).model_dump(mode="json"),
                    "cost_usd": await project_cost(session, message.project_id),
                },
            )

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
