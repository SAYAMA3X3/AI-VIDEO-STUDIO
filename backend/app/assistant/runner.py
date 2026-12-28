"""Ejecuta las respuestas en segundo plano.

La respuesta no depende de la conexión del navegador: si se recarga la página, sigue su curso
y la nueva conexión recibe lo escrito hasta el momento. El estado en vivo está en memoria, así
que el servidor debe ejecutarse con un solo proceso.
"""

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import update

from ..db import SessionLocal
from ..models import Generation, Message, Project
from .base import Assistant, AssistantError, AssistantRequest, Finished, TextDelta
from .context import describe, load_items, load_turns

log = logging.getLogger(__name__)

INTERRUPTED = "El servidor se detuvo antes de terminar la respuesta."


class Run:
    def __init__(self) -> None:
        self.text = ""
        self.saving = False
        self.done = False
        self.changed = asyncio.Condition()
        self.task: asyncio.Task[None] | None = None

    async def notify(self) -> None:
        async with self.changed:
            self.changed.notify_all()


class Runner:
    def __init__(self) -> None:
        self._runs: dict[uuid.UUID, Run] = {}

    def start(self, assistant: Assistant, message_id: uuid.UUID, generation_id: uuid.UUID) -> None:
        run = Run()
        self._runs[message_id] = run
        run.task = asyncio.create_task(self._execute(run, assistant, message_id, generation_id))

    def cancel(self, message_id: uuid.UUID) -> bool:
        run = self._runs.get(message_id)
        if run is None or run.task is None:
            return False
        # Una vez que empieza el guardado del resultado ya no se interrumpe.
        if not run.saving and not run.task.cancelling():
            run.task.cancel()
        return True

    async def cancel_and_wait(self, message_ids: list[uuid.UUID]) -> None:
        tasks = [
            run.task for i in message_ids if (run := self._runs.get(i)) is not None and run.task
        ]
        for message_id in message_ids:
            self.cancel(message_id)
        await asyncio.gather(*tasks, return_exceptions=True)

    async def shutdown(self) -> None:
        await self.cancel_and_wait(list(self._runs))

    async def follow(self, message_id: uuid.UUID) -> AsyncIterator[str | None]:
        """Entrega el texto nuevo según llega; `None` indica que no hay novedades."""
        run = self._runs.get(message_id)
        if run is None:
            return
        sent = 0
        while True:
            if len(run.text) > sent:
                chunk, sent = run.text[sent:], len(run.text)
                yield chunk
                continue
            if run.done:
                return
            idle = False
            async with run.changed:
                # Se vuelve a comprobar con el bloqueo tomado para no perder un aviso.
                if len(run.text) == sent and not run.done:
                    try:
                        await asyncio.wait_for(run.changed.wait(), timeout=10)
                    except TimeoutError:
                        idle = True
            if idle:
                yield None

    async def _execute(
        self, run: Run, assistant: Assistant, message_id: uuid.UUID, generation_id: uuid.UUID
    ) -> None:
        status, error = "complete", None
        finished: Finished | None = None
        try:
            request = await _build_request(message_id)
            async for event in assistant.stream(request):
                if isinstance(event, TextDelta):
                    run.text += event.text.replace("\x00", "")
                    await run.notify()
                else:
                    finished = event
            if finished is None:
                status, error = "error", "La respuesta terminó de forma inesperada."
            elif finished.error:
                status, error = "error", finished.error
        except asyncio.CancelledError:
            status = "cancelled"
        except AssistantError as failure:
            status, error = "error", str(failure)
        except Exception:
            log.exception("Fallo al generar la respuesta %s", message_id)
            status, error = "error", "Error interno del servidor al generar la respuesta."

        run.saving = True
        try:
            for wait in (1, 5, 15, None):
                try:
                    await _save_result(message_id, generation_id, run.text, status, error, finished)
                    break
                except Exception:
                    log.exception("No se pudo guardar la respuesta %s", message_id)
                    if wait is not None:
                        await asyncio.sleep(wait)
        finally:
            run.done = True
            self._runs.pop(message_id, None)
            await run.notify()


runner = Runner()


async def _build_request(message_id: uuid.UUID) -> AssistantRequest:
    async with SessionLocal() as session:
        reply = await session.get_one(Message, message_id)
        project = await session.get_one(Project, reply.project_id)
        turns = await load_turns(session, project.id, before_seq=reply.seq)
        characters, scenes = await load_items(session, project.id)
        return AssistantRequest(turns, describe(project, characters, scenes))


def generation_result(status: str, error: str | None, finished: Finished | None) -> dict[str, Any]:
    """Valores con los que se cierra un intento, incluido su costo si se conoce."""
    values: dict[str, Any] = {
        "status": status,
        "error": error,
        "finished_at": datetime.now(UTC),
    }
    if finished:
        values |= {
            "model": finished.model,
            "input_tokens": finished.input_tokens,
            "output_tokens": finished.output_tokens,
            "cost_usd": finished.cost_usd,
        }
    return values


async def _save_result(
    message_id: uuid.UUID,
    generation_id: uuid.UUID,
    text: str,
    status: str,
    error: str | None,
    finished: Finished | None,
) -> None:
    async with SessionLocal.begin() as session:
        await session.execute(
            update(Message)
            .where(Message.id == message_id)
            .values(content=text, status=status, error=error)
        )
        await session.execute(
            update(Generation)
            .where(Generation.id == generation_id)
            .values(**generation_result(status, error, finished))
        )


async def mark_interrupted() -> None:
    """Al arrancar no hay nada en marcha: lo que quedó a medias pasa a error reintentable."""
    async with SessionLocal.begin() as session:
        await session.execute(
            update(Message)
            .where(Message.status == "streaming")
            .values(status="error", error=INTERRUPTED)
        )
        await session.execute(
            update(Generation)
            .where(Generation.status == "running")
            .values(status="error", error=INTERRUPTED, finished_at=datetime.now(UTC))
        )
