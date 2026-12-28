import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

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


Line = Annotated[CleanStr, Field(max_length=300)]
Text = Annotated[CleanStr, Field(max_length=4000)]


class CharacterData(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=120),
        BeforeValidator(_without_nul),
    ] = "Personaje nuevo"
    role: Line = ""
    on_screen: bool = True
    age: Line = ""
    face: Text = ""
    front_view: Text = ""
    side_view: Text = ""
    body: Text = ""
    features: Text = ""
    wardrobe: Text = ""
    voice: Text = ""
    expressions: Text = ""
    identity: Text = ""


class SceneData(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Line = ""
    duration_seconds: int = Field(default=8, ge=1, le=60)
    description: Text = ""
    character_ids: list[uuid.UUID] = Field(default=[], max_length=50)
    dialogue: Text = ""
    camera: Text = ""
    lighting: Text = ""
    ambience: Text = ""
    image_prompt: Text = ""
    animation_prompt: Text = ""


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
    draft: CleanStr | None = Field(default=None, max_length=20_000)


class ScriptPatch(BaseModel):
    version: int
    script: CleanStr = Field(max_length=500_000)


class ItemPatch(BaseModel):
    """Campos de una ficha que cambiaron, junto a la versión de partida."""

    version: int
    data: dict[str, Any]


class OrderIn(BaseModel):
    ids: list[uuid.UUID]


class GenerateIn(BaseModel):
    instructions: CleanStr = Field(default="", max_length=4000)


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
    script_version: int
    approved_stages: int
    draft: str
    version: int
    created_at: datetime
    updated_at: datetime


class CharacterOut(FromORM):
    id: uuid.UUID
    version: int
    data: CharacterData


class SceneOut(FromORM):
    id: uuid.UUID
    version: int
    data: SceneData


class ProjectDetail(ProjectOut):
    characters: list[CharacterOut]
    scenes: list[SceneOut]
    # Último intento de generar cada etapa.
    jobs: list["GenerationOut"]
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


class EstimateOut(BaseModel):
    cost_usd: float | None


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
