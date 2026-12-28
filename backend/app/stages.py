"""Etapas de una producción, en orden. Cada una se abre al aprobar la anterior."""

from dataclasses import dataclass
from typing import Literal

StageId = Literal["script", "characters", "scenes"]


@dataclass(frozen=True)
class Stage:
    id: StageId
    name: str
    subject: str  # Con artículo, para los mensajes.


STAGES = (
    Stage("script", "Guion", "el guion"),
    Stage("characters", "Personajes", "los personajes"),
    Stage("scenes", "Escenas", "las escenas"),
)
STAGE_IDS = tuple(stage.id for stage in STAGES)


def stage_index(stage: str) -> int:
    return STAGE_IDS.index(stage)  # type: ignore[arg-type]


class StageLocked(Exception):
    """La etapa no admite cambios en este momento."""


def require_open(approved_stages: int, stage: str) -> None:
    index = stage_index(stage)
    if index < approved_stages:
        raise StageLocked(f"Ya aprobaste {STAGES[index].subject}. Reabre la etapa para cambiarla.")
    if index > approved_stages:
        raise StageLocked(f"Antes tienes que aprobar {STAGES[approved_stages].subject}.")
