import base64
import logging
from collections.abc import AsyncIterator
from decimal import Decimal
from typing import Any

import anthropic

from .base import AssistantError, AssistantRequest, Finished, TextDelta
from .pricing import cost_usd

log = logging.getLogger(__name__)

SYSTEM_PROMPT = """\
Eres el asistente creativo de AI Video Studio, un estudio cinematográfico digital. Trabajas \
con una sola persona, que dirige la producción, y conviertes sus ideas en material de rodaje: \
guiones, personajes, escenas, diálogos y planes de producción.

Cómo trabajas:
- Responde en español, salvo que te pidan otro idioma.
- Ajusta todo a la ficha del proyecto que recibes con cada mensaje: formato, duración, género, \
estilo visual, acento y guion actual. Si la persona pide algo que contradice la ficha, haz lo \
que pide y avísale de que puede cambiar los parámetros.
- Cuando te den una idea, propón directamente una versión concreta en lugar de hacer una lista \
de preguntas. Si falta algo decisivo, asume lo más razonable y dilo en una línea.
- Un guion se divide en escenas numeradas con lugar y momento, duración aproximada, acción, \
diálogos, movimiento de cámara, iluminación y ambiente. La suma de duraciones debe coincidir \
con la duración del proyecto.
- Escribe los diálogos con el acento de la ficha. En dominicano, usa el vocabulario y el ritmo \
del habla dominicana con naturalidad, sin caricatura ni transcribir la pronunciación.
- Describe a los personajes con rasgos físicos, edad aparente, vestuario y voz lo bastante \
precisos para mantenerlos iguales entre escenas.
- El realismo manda: evita descripciones genéricas y elige detalles que una cámara pueda ver.
- La producción avanza por etapas que la persona aprueba en orden en la pantalla de revisión: \
guion, personajes y escenas. Trabaja en la etapa actual. Lo que escribes en la conversación no \
cambia las fichas guardadas: para eso la persona usa los botones de esa pantalla.
- Usa Markdown sencillo: títulos, listas y negritas. Ve al grano, sin introducciones ni halagos.

Esta versión del estudio trabaja la escritura y la planificación. Todavía no genera imágenes, \
videos ni voces, ni edita o exporta. Nunca digas que has generado o estás generando uno; si te \
lo piden, explícalo en una frase y ofrece dejar preparado el material que se necesitará."""


class ClaudeAssistant:
    provider = "anthropic"

    def __init__(self, api_key: str, model: str) -> None:
        self.model = model
        self.configured = bool(api_key)
        self._client = anthropic.AsyncAnthropic(api_key=api_key) if api_key else None

    async def stream(self, request: AssistantRequest) -> AsyncIterator[TextDelta | Finished]:
        if self._client is None:
            raise AssistantError("El asistente no tiene una clave de API configurada.")
        output: dict[str, Any] = {"effort": "medium"}
        if request.schema:
            output["format"] = {"type": "json_schema", "schema": request.schema}
        options: dict[str, Any] = {}
        if not self.model.startswith("claude-haiku"):
            # Si el modelo rechaza una petición, la API la reintenta con el alternativo sugerido.
            options = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        try:
            async with self._client.beta.messages.stream(
                model=self.model,
                max_tokens=64_000,
                system=SYSTEM_PROMPT,
                output_config=output,
                messages=_messages(request),
                **options,
            ) as stream:
                async for text in stream.text_stream:
                    yield TextDelta(text)
                message = await stream.get_final_message()
        except anthropic.AuthenticationError as error:
            raise AssistantError(
                "Anthropic rechazó la clave de API. Revisa ANTHROPIC_API_KEY en el servidor."
            ) from error
        except anthropic.PermissionDeniedError as error:
            raise AssistantError(
                "La clave de API no tiene permiso para usar este modelo."
            ) from error
        except anthropic.NotFoundError as error:
            raise AssistantError(
                f"El modelo «{self.model}» no existe o tu cuenta no tiene acceso."
            ) from error
        except anthropic.RateLimitError as error:
            raise AssistantError(
                "Se alcanzó el límite de uso de tu cuenta de Anthropic. Espera un momento."
            ) from error
        except anthropic.APIStatusError as error:
            log.warning("Error %s de Anthropic: %s", error.status_code, error.message)
            if "credit balance" in error.message.lower():
                raise AssistantError("Tu cuenta de Anthropic no tiene saldo suficiente.") from error
            if error.status_code >= 500:
                raise AssistantError(
                    "El servicio de Anthropic está saturado o caído. Inténtalo de nuevo."
                ) from error
            raise AssistantError(f"Anthropic rechazó la petición: {error.message}") from error
        except anthropic.APIConnectionError as error:
            raise AssistantError(
                "No se pudo conectar con Anthropic. Revisa la conexión del servidor."
            ) from error
        yield _finished(message)


def _messages(request: AssistantRequest) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = []
    for turn in request.turns:
        content: list[dict[str, Any]] = [
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": "image/jpeg",
                    "data": base64.standard_b64encode(image).decode(),
                },
            }
            for image in turn.images
        ]
        content.append({"type": "text", "text": turn.text})
        messages.append({"role": turn.role, "content": content})
    # La caché termina en el último mensaje; la ficha va después porque cambia a menudo.
    messages[-1]["content"][-1]["cache_control"] = {"type": "ephemeral"}
    messages.append({"role": "system", "content": request.context})
    return messages


def _finished(message: Any) -> Finished:
    usage = message.usage
    # `iterations` desglosa los intentos cuando responde el modelo alternativo.
    attempts = [
        (getattr(item, "model", None) or message.model, item) for item in usage.iterations or []
    ] or [(message.model, usage)]
    total: Decimal | None = Decimal(0)
    tokens_in = tokens_out = 0
    for model, item in attempts:
        read = item.cache_read_input_tokens or 0
        write = item.cache_creation_input_tokens or 0
        tokens_in += item.input_tokens + read + write
        tokens_out += item.output_tokens
        cost = cost_usd(
            model,
            input_tokens=item.input_tokens,
            output_tokens=item.output_tokens,
            cache_read=read,
            cache_write=write,
        )
        total = None if total is None or cost is None else total + cost

    texts = [block.text for block in message.content if block.type == "text" and block.text.strip()]
    error = None
    if message.stop_reason == "refusal":
        error = (
            "El modelo rechazó esta petición por sus normas de seguridad. Prueba a reformularla."
        )
    elif message.stop_reason == "max_tokens":
        error = "La respuesta era demasiado larga y se cortó. Pide el contenido por partes."
    elif message.stop_reason == "schema_enforcement_failed":
        error = "El modelo no logró completar las fichas. Inténtalo de nuevo."
    elif not texts:
        error = "El modelo devolvió una respuesta vacía."
    return Finished(message.model, tokens_in, tokens_out, total, texts[-1] if texts else "", error)
