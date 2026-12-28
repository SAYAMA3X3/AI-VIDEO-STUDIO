import asyncio
import json

from app.assistant.runner import INTERRUPTED, mark_interrupted
from app.db import SessionLocal
from app.models import Message


async def send(client, project, content="Una noche lluviosa"):
    return await client.post(f"/api/projects/{project['id']}/messages", json={"content": content})


async def follow(client, message_id):
    body = (await client.get(f"/api/messages/{message_id}/stream")).text
    events = []
    for block in body.strip().split("\n\n"):
        if block.startswith("event: "):
            name, data = block.split("\n", 1)
            events.append((name.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return events


async def test_reply_is_streamed_saved_and_costed(client, project, assistant, png):
    await client.post(f"/api/projects/{project['id']}/assets", files={"file": ("a.png", png)})
    await client.patch(
        f"/api/projects/{project['id']}",
        json={"version": 1, "draft": "Una", "parameters": {"accent": "dominicano"}},
    )
    sent = await send(client, project)
    assert sent.status_code == 202
    question, reply = sent.json()["messages"]
    assert len(question["assets"]) == 1
    assert sent.json()["project"]["draft"] == ""

    events = await follow(client, reply["id"])
    text = "".join(data["text"] for name, data in events if name == "delta")
    assert text == "Escena 1. Llueve."
    assert events[-1][0] == "done"
    assert events[-1][1]["cost_usd"] == 0.0125
    assert events[-1][1]["message"]["status"] == "complete"

    request = assistant.requests[0]
    assert request.turns[0].images[0].startswith(b"\xff\xd8")
    assert "Formato: 16:9" in request.context
    assert "español dominicano" in request.context

    history = (await client.get("/api/generations")).json()
    assert history["total_cost_usd"] == 0.0125
    assert history["items"][0]["status"] == "complete"

    # El gasto registrado no desaparece con el proyecto.
    await client.delete(f"/api/projects/{project['id']}")
    history = (await client.get("/api/generations")).json()
    assert history["total_cost_usd"] == 0.0125
    assert history["items"][0]["project_id"] is None


async def test_failure_can_be_retried(client, project, assistant):
    assistant.failure = "Sin saldo"
    reply = (await send(client, project)).json()["messages"][1]
    failed = (await follow(client, reply["id"]))[-1][1]["message"]
    assert (failed["status"], failed["error"]) == ("error", "Sin saldo")

    assistant.failure = None
    assert (await client.post(f"/api/messages/{reply['id']}/retry")).status_code == 202
    done = (await follow(client, reply["id"]))[-1][1]["message"]
    assert (done["status"], done["content"]) == ("complete", "Escena 1. Llueve.")
    assert [t.role for t in assistant.requests[1].turns] == ["user"]
    assert (await client.post(f"/api/messages/{reply['id']}/retry")).status_code == 409
    assert (await client.get("/api/generations")).json()["total"] == 2


async def test_stop_keeps_partial_text(client, project, assistant):
    assistant.gate = asyncio.Event()
    reply = (await send(client, project)).json()["messages"][1]
    await assistant.started.wait()
    assert (await send(client, project, "otra")).status_code == 409
    await client.post(f"/api/messages/{reply['id']}/cancel")
    stopped = (await follow(client, reply["id"]))[-1][1]["message"]
    assert (stopped["status"], stopped["content"]) == ("cancelled", "Escena 1. ")
    assert (await client.get("/api/generations")).json()["unreported"] == 1


async def test_deleting_a_project_stops_its_reply(client, project, assistant):
    assistant.gate = asyncio.Event()
    await send(client, project)
    assert (await client.delete(f"/api/projects/{project['id']}")).status_code == 204
    history = (await client.get("/api/generations")).json()
    assert history["items"][0]["status"] == "cancelled"


async def test_without_key_nothing_is_sent(client, project):
    assert (await client.get("/api/status")).json()["assistant_configured"] is False
    assert (await send(client, project)).status_code == 503
    assert (await client.get(f"/api/projects/{project['id']}")).json()["messages"] == []


async def test_restart_marks_unfinished_replies(client, project):
    async with SessionLocal.begin() as session:
        session.add(Message(project_id=project["id"], role="assistant", status="streaming"))
    await mark_interrupted()
    message = (await client.get(f"/api/projects/{project['id']}")).json()["messages"][0]
    assert (message["status"], message["error"]) == ("error", INTERRUPTED)
