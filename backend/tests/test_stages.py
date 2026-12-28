import asyncio
import json

from app.assistant.runner import INTERRUPTED, mark_interrupted
from app.assistant.stage_writer import NewCharacter, NewScene
from app.db import SessionLocal
from app.models import Generation


def character(name, **values):
    return dict.fromkeys(NewCharacter.model_fields, "x") | {
        "name": name,
        "on_screen": True,
        **values,
    }


def scene(title, cast=(), **values):
    return dict.fromkeys(NewScene.model_fields, "x") | {
        "title": title,
        "duration_seconds": 8,
        "characters": list(cast),
        **values,
    }


async def detail(client, project):
    return (await client.get(f"/api/projects/{project['id']}")).json()


async def write_script(client, project, script="INT. BAR"):
    version = (await detail(client, project))["script_version"]
    return await client.patch(
        f"/api/projects/{project['id']}/script", json={"version": version, "script": script}
    )


async def step(client, project, stage, action):
    return await client.post(f"/api/projects/{project['id']}/stages/{stage}/{action}")


async def generate(client, project, stage, instructions=""):
    return await client.post(
        f"/api/projects/{project['id']}/stages/{stage}/generate",
        json={"instructions": instructions},
    )


async def finish(client, response):
    assert response.status_code == 202, response.text
    for _ in range(200):
        job = (await client.get(f"/api/generations/{response.json()['id']}")).json()
        if job["status"] != "running":
            return job
        await asyncio.sleep(0.01)
    raise AssertionError("La generación no terminó.")


async def test_stages_are_approved_in_order(client, project):
    url = f"/api/projects/{project['id']}"
    assert (await step(client, project, "script", "approve")).status_code == 409  # Vacío.
    assert (await step(client, project, "characters", "approve")).status_code == 409
    assert (await client.post(f"{url}/characters")).status_code == 409

    assert (await write_script(client, project)).json()["script_version"] == 2
    assert (await step(client, project, "script", "approve")).json()["approved_stages"] == 1
    locked = await write_script(client, project, "otro")
    assert locked.status_code == 409 and "Reabre" in locked.json()["detail"]

    assert (await step(client, project, "characters", "approve")).json()["approved_stages"] == 2
    assert (await step(client, project, "scenes", "approve")).status_code == 409
    item = (await client.post(f"{url}/scenes")).json()
    assert "escena 1" in (await step(client, project, "scenes", "approve")).json()["detail"]
    await client.patch(
        f"/api/scenes/{item['id']}", json={"version": 1, "data": {"description": "Llueve"}}
    )
    assert (await step(client, project, "scenes", "approve")).json()["approved_stages"] == 3

    # Reabrir conserva el contenido y vuelve a pedir la aprobación de lo que sigue.
    assert (await step(client, project, "script", "reopen")).json()["approved_stages"] == 0
    assert len((await detail(client, project))["scenes"]) == 1


async def test_items_are_edited_ordered_and_deleted(client, project):
    url = f"/api/projects/{project['id']}"
    await write_script(client, project)
    await step(client, project, "script", "approve")
    ana, leo = [(await client.post(f"{url}/characters")).json() for _ in range(2)]
    item = f"/api/characters/{ana['id']}"
    saved = await client.patch(item, json={"version": 1, "data": {"name": "Ana", "age": "30"}})
    assert (saved.json()["version"], saved.json()["data"]["name"]) == (2, "Ana")
    late = await client.patch(item, json={"version": 1, "data": {"name": "Eva"}})
    assert late.status_code == 409 and late.json()["current"]["data"]["name"] == "Ana"
    for bad in ({"name": " "}, {"extra": "x"}):
        response = await client.patch(item, json={"version": 2, "data": bad})
        assert response.status_code == 422

    order = {"ids": [leo["id"], ana["id"]]}
    assert (await client.put(f"{url}/characters/order", json=order)).status_code == 204
    assert (
        await client.put(f"{url}/characters/order", json={"ids": [ana["id"]]})
    ).status_code == 409
    listed = (await detail(client, project))["characters"]
    assert [c["id"] for c in listed] == order["ids"]

    await step(client, project, "characters", "approve")
    shot = (await client.post(f"{url}/scenes")).json()
    await client.patch(
        f"/api/scenes/{shot['id']}",
        json={"version": 1, "data": {"character_ids": [ana["id"], leo["id"]]}},
    )
    await step(client, project, "characters", "reopen")
    assert (await client.delete(item)).status_code == 204
    after = (await detail(client, project))["scenes"][0]
    assert after["data"]["character_ids"] == [leo["id"]]
    assert after["version"] == 3


async def test_assistant_writes_each_stage(client, project, assistant):
    nothing = await generate(client, project, "script")
    assert nothing.status_code == 409 and "idea" in nothing.json()["detail"]
    await client.post(f"/api/projects/{project['id']}/messages", json={"content": "Una pareja"})
    assistant.text = "ESCENA 1"
    assert (await finish(client, await generate(client, project, "script")))["cost_usd"] == 0.0125
    assert (await detail(client, project))["script"] == "ESCENA 1"
    await step(client, project, "script", "approve")

    assistant.text = json.dumps({"characters": [character("Ana"), character("Leo")]})
    await finish(client, await generate(client, project, "characters"))
    ana, leo = (await detail(client, project))["characters"]
    await step(client, project, "characters", "approve")

    assistant.text = json.dumps(
        {"scenes": [scene("Uno", ["Ana", "Leo"]), scene("Dos", ["Leo"], description="y" * 5000)]}
    )
    await finish(client, await generate(client, project, "scenes"))
    schema = json.dumps(assistant.requests[-1].schema)
    assert '"Ana"' in schema and "8 segundos" not in schema
    scenes = (await detail(client, project))["scenes"]
    assert scenes[0]["data"]["character_ids"] == [ana["id"], leo["id"]]
    assert len(scenes[1]["data"]["description"]) == 4000

    # Regenerar conserva a quien mantiene el nombre y retira de las escenas a quien ya no está.
    await step(client, project, "characters", "reopen")
    assistant.text = json.dumps({"characters": [character(" ana ", age="40")]})
    await finish(client, await generate(client, project, "characters", "Quita a Leo"))
    assert "Quita a Leo" in assistant.requests[-1].turns[-1].text
    after = await detail(client, project)
    assert [c["id"] for c in after["characters"]] == [ana["id"]]
    assert [s["data"]["character_ids"] for s in after["scenes"]] == [[ana["id"]], []]
    assert {job["kind"] for job in after["jobs"]} == {"script", "characters", "scenes"}


async def test_failed_or_stopped_generation_keeps_the_previous_version(client, project, assistant):
    await write_script(client, project)
    await step(client, project, "script", "approve")
    await client.post(f"/api/projects/{project['id']}/characters")

    assistant.text = '{"characters": [{"name": "Ana"}]}'
    job = await finish(client, await generate(client, project, "characters"))
    assert job["status"] == "error" and "incompletas" in job["error"]
    assert job["cost_usd"] == 0.0125  # Se cobró aunque no sirva.

    assistant.gate = asyncio.Event()
    running = await generate(client, project, "characters")
    assert (await generate(client, project, "characters")).status_code == 409
    assert (await client.post(f"/api/projects/{project['id']}/characters")).status_code == 409
    assert (await step(client, project, "characters", "approve")).status_code == 409
    await client.post(f"/api/generations/{running.json()['id']}/cancel")
    assert (await finish(client, running))["status"] == "cancelled"
    names = [c["data"]["name"] for c in (await detail(client, project))["characters"]]
    assert names == ["Personaje nuevo"]


async def test_deleting_a_project_stops_its_generation(client, project, assistant):
    await write_script(client, project)
    assistant.gate = asyncio.Event()
    running = (await generate(client, project, "script")).json()
    assert (await client.delete(f"/api/projects/{project['id']}")).status_code == 204
    job = (await client.get(f"/api/generations/{running['id']}")).json()
    assert (job["status"], job["project_id"]) == ("cancelled", None)


async def test_restart_releases_an_interrupted_stage(client, project):
    async with SessionLocal.begin() as session:
        session.add(
            Generation(
                project_id=project["id"],
                project_title="x",
                kind="script",
                provider="test",
                model="m",
                status="running",
                prompt="x",
            )
        )
    assert (await write_script(client, project)).status_code == 409
    await mark_interrupted()
    assert (await write_script(client, project)).status_code == 200
    assert (await detail(client, project))["jobs"][0]["error"] == INTERRUPTED


async def test_estimate_and_missing_key(client, project):
    url = f"/api/projects/{project['id']}/stages/script"
    assert 0 < (await client.get(f"{url}/estimate")).json()["cost_usd"] < 1
    assert (await generate(client, project, "script")).status_code == 503
