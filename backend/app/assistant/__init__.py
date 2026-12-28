from functools import lru_cache

from ..config import get_settings
from .base import Assistant
from .claude import ClaudeAssistant


@lru_cache
def get_assistant() -> Assistant:
    settings = get_settings()
    return ClaudeAssistant(
        settings.anthropic_api_key.get_secret_value().strip(), settings.assistant_model
    )
