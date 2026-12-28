from sqlalchemy import update

from app.db import SessionLocal
from app.models import Project
from app.storage import get_storage, original_key, vision_key


async def test_autosave_keeps_changes(client, project):
    saved = await client.patch(
        f"/api/projects/{project['id']}",
        json={
            "version": 1,
            "script": "INT. BAR\x00 - NOCHE",
            "parameters": {**project["parameters"], "aspect_ratio": "9:16"},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["version"] == 2
    detail = (await client.get(f"/api/projects/{project['id']}")).json()
    assert detail["script"] == "INT. BAR - NOCHE"
    assert detail["parameters"]["aspect_ratio"] == "9:16"
    assert detail["title"] == "Lluvia"


async def test_autosave_does_not_overwrite_another_window(client, project):
    url = f"/api/projects/{project['id']}"
    await client.patch(url, json={"version": 1, "title": "Primera"})
    late = await client.patch(url, json={"version": 1, "title": "Segunda"})
    assert late.status_code == 409
    assert late.json()["project"]["title"] == "Primera"
    assert (await client.get(url)).json()["title"] == "Primera"


async def test_projects_saved_before_a_parameter_existed_use_its_default(client, project):
    async with SessionLocal.begin() as session:
        await session.execute(update(Project).values(parameters={"aspect_ratio": "9:16"}))
    parameters = (await client.get(f"/api/projects/{project['id']}")).json()["parameters"]
    assert (parameters["aspect_ratio"], parameters["accent"]) == ("9:16", "neutro")


async def test_rejects_invalid_values(client, project):
    url = f"/api/projects/{project['id']}"
    for body in (
        {"version": 1, "title": "   "},
        {"version": 1, "parameters": {"duration_seconds": 9999}},
        {"version": 1, "unknown": "x"},
    ):
        assert (await client.patch(url, json=body)).status_code == 422


async def test_references_upload_and_cleanup(client, project, png):
    url = f"/api/projects/{project['id']}"
    uploaded = await client.post(f"{url}/assets", files={"file": ("../cara.png", png)})
    assert uploaded.status_code == 201
    asset = uploaded.json()
    assert (asset["filename"], asset["width"], asset["height"]) == ("cara.png", 2000, 1000)
    file = await client.get(f"/api/assets/{asset['id']}/file")
    assert file.content == png and file.headers["content-type"] == "image/png"

    listed = (await client.get("/api/projects")).json()
    assert listed[0]["cover_asset_id"] == asset["id"]

    assert (await client.delete(url)).status_code == 204
    assert (await client.get(url)).status_code == 404
    assert not get_storage().exists(original_key(asset["id"]))
    assert not get_storage().exists(vision_key(asset["id"]))


async def test_rejects_files_that_are_not_images(client, project):
    response = await client.post(
        f"/api/projects/{project['id']}/assets",
        files={"file": ("foto.png", b"<svg onload=alert(1)>", "image/png")},
    )
    assert response.status_code == 415


async def test_rejects_changes_from_other_sites(client):
    foreign = await client.post("/api/projects", json={}, headers={"Origin": "https://evil.test"})
    assert foreign.status_code == 403
    own = await client.post("/api/projects", json={}, headers={"Origin": "http://localhost:3000"})
    assert own.status_code == 201
