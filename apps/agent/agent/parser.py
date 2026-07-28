"""ResponseParser — extract structured tool calls from an LLM completion.

Architecture
------------
Single concern: extract structured tool calls from an LLM completion and
parse their JSON arguments safely. Does NOT validate against tool schemas
(that is the Validator's job). Returns parsed calls or a parse error.

Ported verbatim in behaviour from
``packages/shared/src/ai/parser/response-parser.ts``.

In the LangChain/LangGraph world, ``AIMessage.tool_calls`` is already a list
of ``{"id", "name", "args"}`` dicts with ``args`` parsed to a dict by the
model adapter. We preserve ``raw_arguments`` via ``json.dumps(args)`` for
dedup parity with the TS harness (which serialises the raw model string).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from langchain_core.messages import AIMessage


@dataclass(frozen=True)
class ParsedToolCall:
    """A single parsed tool call extracted from an AIMessage."""

    id: str
    name: str
    arguments: Any
    raw_arguments: str
    parse_error: str | None = None


@dataclass(frozen=True)
class ParsedResponse:
    """Result of ``parse_response``: tool calls + prose content."""

    tool_calls: list[ParsedToolCall]
    content: str


def parse_response(ai_message: AIMessage) -> ParsedResponse:
    """Extract tool calls and content from an ``AIMessage``.

    Mirrors ``ResponseParser.parse`` in the TS source. ``AIMessage.tool_calls``
    is already parsed by LangChain; we re-serialise ``args`` to a JSON string
    for ``raw_arguments`` so duplicate-detection keys match the TS harness.
    """
    content = ai_message.content if isinstance(ai_message.content, str) else ""
    raw_calls = list(ai_message.tool_calls or [])
    tool_calls = [_parse_one(c) for c in raw_calls]
    return ParsedResponse(tool_calls=tool_calls, content=content)


def _parse_one(call: Any) -> ParsedToolCall:
    call_id = str(call.get("id") or "")
    name = str(call.get("name") or "")
    args = call.get("args")
    if args is None:
        args = {}
    raw_arguments = json.dumps(args, sort_keys=False, separators=(", ", ": "))
    # LangChain already parses args to a dict; if somehow it's a string, parse
    # it to mirror the TS JSON.parse path.
    if isinstance(args, str):
        stripped = args.strip()
        if stripped == "":
            return ParsedToolCall(id=call_id, name=name, arguments={}, raw_arguments=args)
        try:
            parsed = json.loads(stripped)
            return ParsedToolCall(id=call_id, name=name, arguments=parsed, raw_arguments=args)
        except (json.JSONDecodeError, ValueError) as err:
            return ParsedToolCall(
                id=call_id,
                name=name,
                arguments={},
                raw_arguments=args,
                parse_error=str(err),
            )
    return ParsedToolCall(id=call_id, name=name, arguments=args, raw_arguments=raw_arguments)
