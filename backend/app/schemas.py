import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints


def _without_nul(value: object) -> object:
    # PostgreSQL no admite el carácter NUL en texto.
    return value.replace("\x00", "") if isinstance(value, str) else value


CleanStr = Annotated[str, BeforeValidator(_without_nul)]
Title = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=160),
    BeforeValidator(_without_nul),
]


class Parameters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    aspect_ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    duration_seconds: int = Field(default=60, ge=15, le=300)
    genre: Literal["accion", "drama", "romance", "suspenso", "ciencia_ficcion", "documental"] = (
        "drama"
    )
    look: Literal["cinematografico", "documental"] = "cinematografico"
    resolution: Literal["1080p", "2160p"] = "1080p"
    accent: Literal["neutro", "dominicano"] = "neutro"


class ProjectCreate(BaseModel):
    title: Title = "Producción sin título"
    draft: CleanStr = Field(default="", max_length=20_000)
    parameters: Parameters = Parameters()


class ProjectPatch(BaseModel):
    """Guardado automático: solo llegan los campos que cambiaron y la versión de partida."""

    model_config = ConfigDict(extra="forbid")

    version: int
    title: Title | None = None
    parameters: Parameters | None = None
    script: CleanStr | None = Field(default=None, max_length=500_000)
    draft: CleanStr | None = Field(default=None, max_length=20_000)


class FromORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class AssetOut(FromORM):
    id: uuid.UUID
    message_id: uuid.UUID | None
    filename: str
    media_type: str
    width: int
    height: int
    created_at: datetime


class MessageOut(FromORM):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    status: Literal["complete", "streaming", "error", "cancelled"]
    error: str | None
    created_at: datetime
    assets: list[AssetOut]


class ProjectOut(FromORM):
    id: uuid.UUID
    title: str
    parameters: Parameters
    script: str
    draft: str
    version: int
    created_at: datetime
    updated_at: datetime


class ProjectDetail(ProjectOut):
    messages: list[MessageOut]
    assets: list[AssetOut]
    cost_usd: float


class ProjectSummary(BaseModel):
    id: uuid.UUID
    title: str
    parameters: Parameters
    updated_at: datetime
    cover_asset_id: uuid.UUID | None
    message_count: int
    cost_usd: float


class MessageCreate(BaseModel):
    content: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000),
        BeforeValidator(_without_nul),
    ]


class SendResult(BaseModel):
    project: ProjectOut
    messages: list[MessageOut]


class GenerationOut(FromORM):
    id: uuid.UUID
    project_id: uuid.UUID | None
    project_title: str
    kind: str
    provider: str
    model: str
    status: Literal["running", "complete", "error", "cancelled"]
    prompt: str
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: float | None
    error: str | None
    started_at: datetime
    finished_at: datetime | None


class HistoryOut(BaseModel):
    items: list[GenerationOut]
    total: int
    total_cost_usd: float
    # Intentos cuyo costo el proveedor no llegó a informar (detenidos o fallidos).
    unreported: int


class StatusOut(BaseModel):
    assistant_configured: bool
    assistant_model: str
    max_upload_mb: int
