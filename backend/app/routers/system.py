from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..assistant import get_assistant
from ..assistant.base import Assistant
from ..config import get_settings
from ..db import get_session
from ..models import Generation
from ..schemas import GenerationOut, HistoryOut, StatusOut

router = APIRouter(prefix="/api", tags=["estudio"])


@router.get("/status", response_model=StatusOut)
async def status(assistant: Assistant = Depends(get_assistant)):
    return StatusOut(
        assistant_configured=assistant.configured,
        assistant_model=assistant.model,
        max_upload_mb=get_settings().max_upload_mb,
    )


@router.get("/health")
async def health(session: AsyncSession = Depends(get_session)):
    await session.execute(select(1))
    return {"ok": True}


@router.get("/generations", response_model=HistoryOut)
async def history(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: AsyncSession = Depends(get_session),
):
    items = await session.scalars(
        select(Generation)
        .order_by(Generation.started_at.desc(), Generation.id)
        .limit(limit)
        .offset(offset)
    )
    total, cost, unreported = (
        await session.execute(
            select(
                func.count(),
                func.coalesce(func.sum(Generation.cost_usd), 0),
                func.count().filter(Generation.cost_usd.is_(None), Generation.status != "running"),
            ).select_from(Generation)
        )
    ).one()
    return HistoryOut(
        items=[GenerationOut.model_validate(i) for i in items],
        total=total,
        total_cost_usd=float(cost),
        unreported=unreported,
    )
