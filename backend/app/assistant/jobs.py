"""Generación de etapas en segundo plano. El estado se consulta en la tabla `generations`."""

import asyncio
import logging
import uuid

from sqlalchemy import update

from ..db import SessionLocal
from ..models import Generation
from ..stages import StageLocked
from .base import Assistant, AssistantError, AssistantRequest, Finished
from .runner import generation_result
from .stage_writer import apply_result

log = logging.getLogger(__name__)


class StageJobs:
    def __init__(self) -> None:
        self._tasks: dict[uuid.UUID, asyncio.Task[None]] = {}
        self._saving: set[uuid.UUID] = set()

    def start(
        self,
        assistant: Assistant,
        generation_id: uuid.UUID,
        project_id: uuid.UUID,
        stage: str,
        request: AssistantRequest,
    ) -> None:
        self._tasks[generation_id] = asyncio.create_task(
            self._execute(assistant, generation_id, project_id, stage, request)
        )

    def cancel(self, generation_id: uuid.UUID) -> None:
        task = self._tasks.get(generation_id)
        # Una vez que empieza el guardado del resultado ya no se interrumpe.
        if task and generation_id not in self._saving and not task.cancelling():
            task.cancel()

    async def cancel_and_wait(self, generation_ids: list[uuid.UUID]) -> None:
        tasks = [self._tasks[i] for i in generation_ids if i in self._tasks]
        for generation_id in generation_ids:
            self.cancel(generation_id)
        await asyncio.gather(*tasks, return_exceptions=True)

    async def shutdown(self) -> None:
        await self.cancel_and_wait(list(self._tasks))

    async def _execute(
        self,
        assistant: Assistant,
        generation_id: uuid.UUID,
        project_id: uuid.UUID,
        stage: str,
        request: AssistantRequest,
    ) -> None:
        status, error = "complete", None
        finished: Finished | None = None
        try:
            async for event in assistant.stream(request):
                if isinstance(event, Finished):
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
            log.exception("Fallo al generar la etapa %s de %s", stage, project_id)
            status, error = "error", "Error interno del servidor al generar la etapa."

        self._saving.add(generation_id)
        try:
            if status == "complete" and finished:
                try:
                    # El contenido y su estado se guardan juntos o no se guarda ninguno.
                    async with SessionLocal.begin() as session:
                        await apply_result(session, project_id, stage, finished.text)
                        await session.execute(
                            update(Generation)
                            .where(Generation.id == generation_id)
                            .values(**generation_result(status, None, finished))
                        )
                    return
                except (AssistantError, StageLocked) as failure:
                    log.warning("Resultado descartado en la etapa %s: %r", stage, failure.__cause__)
                    status, error = "error", str(failure)
                except Exception:
                    log.exception("No se pudo guardar la etapa %s de %s", stage, project_id)
                    status, error = "error", "No se pudo guardar el resultado."
            for wait in (1, 5, 15, None):
                try:
                    async with SessionLocal.begin() as session:
                        await session.execute(
                            update(Generation)
                            .where(Generation.id == generation_id)
                            .values(**generation_result(status, error, finished))
                        )
                    return
                except Exception:
                    log.exception("No se pudo guardar el estado de %s", generation_id)
                    if wait is not None:
                        await asyncio.sleep(wait)
        finally:
            self._saving.discard(generation_id)
            self._tasks.pop(generation_id, None)


stage_jobs = StageJobs()
