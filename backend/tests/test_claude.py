"""Comprueba lo que se envía a la API de Claude y cómo se interpreta, sin salir a la red."""

import json
from decimal import Decimal

import anthropic
import httpx2
import pytest

from app.assistant.base import AssistantError, AssistantRequest, Finished, TextDelta, Turn
from app.assistant.claude import ClaudeAssistant
from app.assistant.stage_writer import _json_schema, _scenes_model


def sse(*events):
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events)


def reply(stop_reason="end_turn", text="Hola"):
    usage = {
        "input_tokens": 1000,
        "output_tokens": 1,
        "cache_read_input_tokens": 2000,
        "cache_creation_input_tokens": 400,
    }
    message = {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": "claude-opus-5-6",
        "content": [],
        "stop_reason": None,
        "stop_sequence": None,
        "usage": usage,
    }
    return sse(
        {"type": "message_start", "message": message},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}},
        {"type": "content_block_stop", "index": 0},
        {
            "type": "message_delta",
            "delta": {"stop_reason": stop_reason, "stop_sequence": None},
            "usage": {"output_tokens": 500},
        },
        {"type": "message_stop"},
    )


def assistant_with(handler):
    assistant = ClaudeAssistant("sk-test", "claude-opus-5-6")
    assistant._client = anthropic.AsyncAnthropic(
        api_key="sk-test",
        max_retries=0,
        http_client=anthropic.DefaultAsyncHttpxClient(transport=httpx2.MockTransport(handler)),
    )
    return assistant


async def collect(assistant):
    request = AssistantRequest([Turn("user", "Hola", [b"jpeg"])], "Ficha")
    return [event async for event in assistant.stream(request)]


async def test_request_and_cost():
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content))
        return httpx2.Response(200, text=reply(), headers={"content-type": "text/event-stream"})

    events = await collect(assistant_with(handler))
    assert events[0] == TextDelta("Hola")
    assert isinstance(events[1], Finished)
    assert (events[1].input_tokens, events[1].output_tokens) == (3400, 500)
    # 1000×4 + 500×20 + 2000×0,20 + 400×5, por millón
    assert events[1].cost_usd == Decimal("0.0164")
    assert events[1].error is None

    assert seen["model"] == "claude-opus-5-6"
    assert [m["role"] for m in seen["messages"]] == ["user", "system"]
    assert [b["type"] for b in seen["messages"][0]["content"]] == ["image", "text"]
    assert seen["fallbacks"] == "default"


async def test_structured_request():
    seen = {}

    def handler(request):
        seen.update(json.loads(request.content))
        body = reply(stop_reason=stop, text="{}")
        return httpx2.Response(200, text=body, headers={"content-type": "text/event-stream"})

    stop = "end_turn"
    schema = _json_schema(_scenes_model(["Ana"]))
    request = AssistantRequest([Turn("user", "Hola")], "Ficha", schema)
    events = [event async for event in assistant_with(handler).stream(request)]
    assert seen["output_config"]["format"] == {"type": "json_schema", "schema": schema}
    assert events[-1].text == "{}"

    stop = "schema_enforcement_failed"
    events = [event async for event in assistant_with(handler).stream(request)]
    assert "no logró completar" in events[-1].error


async def test_refusal_is_reported_with_its_cost():
    def handler(_):
        body = reply(stop_reason="refusal", text="No")
        return httpx2.Response(200, text=body, headers={"content-type": "text/event-stream"})

    finished = (await collect(assistant_with(handler)))[-1]
    assert "normas de seguridad" in finished.error
    assert finished.cost_usd > 0


@pytest.mark.parametrize(
    ("status", "expected"),
    [(401, "clave de API"), (404, "no existe"), (429, "límite de uso"), (529, "saturado")],
)
async def test_errors_are_explained(status, expected):
    def handler(_):
        error = {"type": "error", "error": {"type": "x", "message": "detail"}}
        return httpx2.Response(status, json=error)

    with pytest.raises(AssistantError, match=expected):
        await collect(assistant_with(handler))
