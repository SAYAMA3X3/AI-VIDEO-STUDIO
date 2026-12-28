"""Contrato común de los asistentes. Un motor nuevo solo tiene que implementar `stream`."""

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal, Protocol


@dataclass
class Turn:
    role: Literal["user", "assistant"]
    text: str
    images: list[bytes] = field(default_factory=list)  # JPEG


@dataclass
class AssistantRequest:
    turns: list[Turn]
    context: str  # Ficha actual del proyecto.
    schema: dict[str, Any] | None = None  # Si se indica, la respuesta es JSON con esta forma.


@dataclass
class TextDelta:
    text: str


@dataclass
class Finished:
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: Decimal | None  # None si no se conoce la tarifa del modelo.
    text: str = ""  # Respuesta completa.
    error: str | None = None  # La respuesta terminó mal, pero consumió tokens.


class AssistantError(Exception):
    """Fallo con un mensaje en español listo para mostrar."""


class Assistant(Protocol):
    provider: str
    model: str
    configured: bool

    def stream(self, request: AssistantRequest) -> AsyncIterator[TextDelta | Finished]: ...
