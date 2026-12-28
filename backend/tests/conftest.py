"""Las pruebas usan PostgreSQL de verdad, en una base aparte cuyo nombre termina en _test."""

import asyncio
import io
import os
import tempfile

os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+asyncpg://studio:studio@localhost:5432/studio_test"
)
os.environ["STORAGE_DIR"] = tempfile.mkdtemp(prefix="studio-test-")
os.environ["ANTHROPIC_API_KEY"] = ""
if not os.environ["DATABASE_URL"].endswith("_test"):
    raise RuntimeError("La base de datos de pruebas debe terminar en _test: se vacía cada vez.")

from decimal import Decimal  # noqa: E402

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.assistant import get_assistant  # noqa: E402
from app.assistant.base import AssistantError, Finished, TextDelta  # noqa: E402
from app.assistant.jobs import stage_jobs  # noqa: E402
from app.assistant.runner import runner  # noqa: E402
from app.db import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402


class ScriptedAssistant:
    """Doble de pruebas: responde lo que indique cada caso."""

    provider = "test"
    model = "test-model"
    configured = True

    def __init__(self):
        self.requests = []
        self.started = asyncio.Event()
        self.text = "Escena 1. Llueve."
        self.failure: str | None = None
        self.gate: asyncio.Event | None = None

    async def stream(self, request):
        self.requests.append(request)
        self.started.set()
        yield TextDelta("Escena 1. ")
        if self.gate:
            await self.gate.wait()
        if self.failure:
            raise AssistantError(self.failure)
        yield TextDelta("Llueve.")
        yield Finished("test-model", 100, 20, Decimal("0.0125"), self.text)


@pytest.fixture(scope="session", autouse=True)
async def schema():
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)
        await connection.run_sync(Base.metadata.create_all)
    yield
    await engine.dispose()


@pytest.fixture(autouse=True)
async def clean():
    yield
    await runner.shutdown()
    await stage_jobs.shutdown()
    app.dependency_overrides.clear()
    async with SessionLocal.begin() as session:
        await session.execute(text("TRUNCATE projects, generations CASCADE"))


@pytest.fixture
def assistant():
    fake = ScriptedAssistant()
    app.dependency_overrides[get_assistant] = lambda: fake
    return fake


@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as http:
        yield http


@pytest.fixture
async def project(client):
    return (await client.post("/api/projects", json={"title": "Lluvia"})).json()


@pytest.fixture
def png():
    output = io.BytesIO()
    Image.new("RGBA", (2000, 1000), (200, 160, 60, 128)).save(output, "PNG")
    return output.getvalue()
