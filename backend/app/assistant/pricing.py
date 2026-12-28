"""Tarifas públicas de la API de Anthropic en USD por millón de tokens (diciembre de 2026).

Revisar en https://platform.claude.com/docs/en/about-claude/pricing al cambiar de modelo.
"""

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Price:
    input: Decimal
    output: Decimal
    cache_read: Decimal

    @property
    def cache_write(self) -> Decimal:
        return self.input * Decimal("1.25")


PRICES = {
    "claude-opus-5-6": Price(Decimal("4"), Decimal("20"), Decimal("0.20")),
    "claude-opus-5-5": Price(Decimal("4"), Decimal("20"), Decimal("0.20")),
    "claude-opus-5": Price(Decimal("5"), Decimal("25"), Decimal("0.50")),
    "claude-opus-4-8": Price(Decimal("5"), Decimal("25"), Decimal("0.50")),
    "claude-sonnet-5-6": Price(Decimal("2"), Decimal("10"), Decimal("0.10")),
    "claude-sonnet-5-5": Price(Decimal("2"), Decimal("10"), Decimal("0.10")),
}


def cost_usd(
    model: str, *, input_tokens: int, output_tokens: int, cache_read: int, cache_write: int
) -> Decimal | None:
    price = PRICES.get(model)
    if price is None:
        return None
    return (
        input_tokens * price.input
        + output_tokens * price.output
        + cache_read * price.cache_read
        + cache_write * price.cache_write
    ) / Decimal(1_000_000)
