import asyncio
import uuid
from pathlib import PurePath

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..db import get_session
from ..images import InvalidImage, process_image
from ..models import Asset, Project
from ..schemas import AssetOut
from ..storage import delete_asset_files, get_storage, original_key, vision_key
from .projects import require_project

router = APIRouter(prefix="/api", tags=["referencias"])

MAX_PENDING = 10


@router.post("/projects/{project_id}/assets", response_model=AssetOut, status_code=201)
async def upload_asset(
    file: UploadFile = File(),
    project: Project = Depends(require_project),
    session: AsyncSession = Depends(get_session),
):
    limit = get_settings().max_upload_mb
    data = await file.read(limit * 1024 * 1024 + 1)
    if len(data) > limit * 1024 * 1024:
        raise HTTPException(413, f"La imagen supera el máximo de {limit} MB.")
    pending = await session.scalar(
        select(func.count()).where(Asset.project_id == project.id, Asset.message_id.is_(None))
    )
    if (pending or 0) >= MAX_PENDING:
        raise HTTPException(409, f"Puedes adjuntar hasta {MAX_PENDING} imágenes por mensaje.")
    try:
        image = await asyncio.to_thread(process_image, data)
    except InvalidImage as error:
        raise HTTPException(415, str(error)) from error

    name = PurePath((file.filename or "").replace("\\", "/").replace("\x00", "")).name
    asset = Asset(
        id=uuid.uuid4(),
        project_id=project.id,
        filename=name[:255] or "imagen",
        media_type=image.media_type,
        size_bytes=len(data),
        width=image.width,
        height=image.height,
    )
    storage = get_storage()
    await asyncio.to_thread(storage.save, original_key(asset.id), data)
    await asyncio.to_thread(storage.save, vision_key(asset.id), image.vision_jpeg)
    try:
        session.add(asset)
        await session.commit()
    except Exception:
        await asyncio.to_thread(delete_asset_files, asset.id)
        raise
    await session.refresh(asset)
    return asset


async def _require_asset(asset_id: uuid.UUID, session: AsyncSession) -> Asset:
    asset = await session.get(Asset, asset_id)
    if asset is None:
        raise HTTPException(404, "Esta imagen no existe.")
    return asset


@router.get("/assets/{asset_id}/file")
async def get_asset_file(asset_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    asset = await _require_asset(asset_id, session)
    try:
        data = await asyncio.to_thread(get_storage().read, original_key(asset.id))
    except FileNotFoundError as error:
        raise HTTPException(404, "Falta el archivo de esta imagen en el servidor.") from error
    return Response(
        data,
        media_type=asset.media_type,
        headers={
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/assets/{asset_id}", status_code=204)
async def delete_asset(asset_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    asset = await _require_asset(asset_id, session)
    if asset.message_id is not None:
        raise HTTPException(409, "La imagen ya forma parte de la conversación.")
    await session.delete(asset)
    await session.commit()
    await asyncio.to_thread(delete_asset_files, asset_id)
    return Response(status_code=204)
