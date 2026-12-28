from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .assistant.jobs import stage_jobs
from .assistant.runner import mark_interrupted, runner
from .config import get_settings
from .db import engine
from .routers import assets, messages, projects, stages, system
from .stages import StageLocked


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    await mark_interrupted()
    yield
    await stage_jobs.shutdown()
    await runner.shutdown()
    await engine.dispose()


app = FastAPI(title="AI Video Studio", lifespan=lifespan)


@app.middleware("http")
async def reject_foreign_origins(request: Request, call_next):
    """El estudio no tiene inicio de sesión: ninguna otra web puede modificarlo ni gastar saldo."""
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin is not None:
        if origin not in get_settings().origins:
            return JSONResponse(
                status_code=403,
                content={"detail": f"Origen no permitido: {origin}. Revisa ALLOWED_ORIGINS."},
            )
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, error: RequestValidationError) -> JSONResponse:
    fields = ", ".join(sorted({str(e["loc"][-1]) for e in error.errors()}))
    return JSONResponse(status_code=422, content={"detail": f"Datos no válidos: {fields}."})


@app.exception_handler(StageLocked)
async def stage_locked(_: Request, error: StageLocked) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": str(error)})


# `stages` va al final: sus rutas genéricas no deben tapar las de los demás módulos.
for module in (projects, messages, assets, system, stages):
    app.include_router(module.router)
