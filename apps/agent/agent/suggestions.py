"""Follow-up suggestion chip generator.

Architecture
------------
Single concern: after the agent finalizes its response, call the LLM with a
tight JSON-only prompt to produce 2-4 short follow-up suggestions the user
might say next. Returns ``{"mode": "single"|"multi", "items": list[str]}``
or ``None`` on any failure (malformed JSON, missing fields, exception).

This module never raises — the caller (the graph node) treats ``None`` as
"no suggestions, fall back to static chips". This keeps the stream resilient:
a suggestion-generation failure must never break the agent run.

The prompt instructs the model to use ``single`` mode for distinct-choice
questions (items are the choices) and ``multi`` for combinable answers. Items
are stripped of trailing punctuation and truncated to 4 entries to keep the
chip row tidy.
"""

from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage

_VALID_MODES = {"single", "multi"}
_MAX_ITEMS = 4
_MAX_ITEM_LEN = 60

_PROMPT = (
    "You are a suggestion generator for a task-management assistant. Given the "
    "conversation and the assistant's last response, generate 2-4 short "
    "follow-up messages the user might say next. Output JSON ONLY, no prose:\n"
    '{"mode": "single"|"multi", "items": ["...", "..."]}\n\n'
    "- Use \"single\" when the last response is a question with distinct "
    'choices (make the items the choices, e.g. "high", "medium", "low").\n'
    "- Use \"multi\" when the user might want to combine multiple answers or "
    "add their own context.\n"
    "- Keep each item under 60 characters. No quotes, no numbering, no "
    "trailing punctuation.\n"
)


def _clean_item(text: str) -> str:
    """Strip surrounding whitespace and trailing punctuation from an item."""
    cleaned = text.strip().strip('"').strip()
    # Strip trailing punctuation: . ? ! , ; :
    cleaned = re.sub(r"[.?!,;:]+$", "", cleaned).strip()
    if len(cleaned) > _MAX_ITEM_LEN:
        cleaned = cleaned[:_MAX_ITEM_LEN].rstrip()
    return cleaned


def _parse_response(raw: str) -> dict[str, Any] | None:
    """Parse and validate the LLM's JSON response.

    Returns the validated dict or ``None`` if the response is malformed,
    missing required fields, has an invalid mode, or produces no usable items.
    """
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(parsed, dict):
        return None
    mode = parsed.get("mode")
    if mode not in _VALID_MODES:
        return None
    raw_items = parsed.get("items")
    if not isinstance(raw_items, list):
        return None
    items = [_clean_item(str(x)) for x in raw_items if isinstance(x, (str, int, float))]
    items = [it for it in items if it]
    if not items:
        return None
    return {"mode": mode, "items": items[:_MAX_ITEMS]}


async def generate_suggestions(
    llm: BaseChatModel,
    history: list[BaseMessage],
    final_text: str,
) -> dict[str, Any] | None:
    """Call the LLM to produce 2-4 follow-up suggestions.

    Returns ``{"mode": "single"|"multi", "items": list[str]}`` or ``None`` on
    any failure. Never raises.
    """
    try:
        system = SystemMessage(content=_PROMPT)
        # Include the last few turns of history + the final text as context.
        recent = history[-6:]
        context_msg = HumanMessage(
            content=(
                f"Assistant's last response:\n{final_text}\n\n"
                "Generate the follow-up suggestions JSON now."
            )
        )
        response = llm.invoke([system, *recent, context_msg])
        content = response.content if isinstance(response.content, str) else str(response.content)
        return _parse_response(content)
    except Exception:
        return None
