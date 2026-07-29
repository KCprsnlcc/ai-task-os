"""SSEEventEmitter — the single serialization seam for the SSE contract.

Owns emitting the exact ``StreamingEvent`` union + terminal result frame
consumed unchanged by apps/web ``agent-store.applyEvent`` and
``agent-client.runAgentStream``.

Wire format: ``data: <json>\\n\\n`` (UTF-8), ``exclude_none`` on every event so
optional fields (e.g. ``message`` on tool events, telemetry on the result) are
omitted when ``None``.

The emitter is transport-agnostic: it is constructed with a ``send`` callable
that receives one fully-formed SSE frame string. The HTTP layer (FastAPI route)
wires ``send`` to the underlying ``sse-starlette`` response; tests wire it to a
list append. This keeps the contract logic fully unit-testable without HTTP.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal

from agent.schemas.events import (
    DoneEvent,
    ErrorEvent,
    PausedEvent,
    ResultEvent,
    ResumedEvent,
    SuggestionsEvent,
    TextEvent,
    ThinkingEvent,
    ToolEvent,
)

ToolStatus = Literal["validated", "executing", "success", "failed"]


class SSEEventEmitter:
    """Serializes agent events into the SSE wire format the frontend expects."""

    def __init__(self, send: Callable[[str], None]) -> None:
        self._send: Callable[[str], None] = send

    def _emit(self, event: Any) -> None:
        body = event.model_dump_json(exclude_none=True)
        self._send(f"data: {body}\n\n")

    def emit_text(self, delta: str) -> None:
        """Emit an incremental assistant text delta."""
        self._emit(TextEvent(delta=delta))

    def emit_thinking(self, delta: str) -> None:
        """Emit a chain-of-thought reasoning step.

        Emitted by the ``think`` graph node before ``call_model`` so the UI
        can render a collapsible "Thinking" section showing the agent's
        reasoning process.
        """
        self._emit(ThinkingEvent(delta=delta))

    def emit_paused(self) -> None:
        """Emit a paused marker (agent awaiting tool execution)."""
        self._emit(PausedEvent())

    def emit_tool(self, tool_name: str, status: ToolStatus, message: str | None = None) -> None:
        """Emit a tool lifecycle progress update.

        ``message`` is omitted from the wire when ``None`` via ``exclude_none``.
        """
        self._emit(ToolEvent(toolName=tool_name, status=status, message=message))

    def emit_resumed(self) -> None:
        """Emit a resumed marker (agent continuing after tool execution)."""
        self._emit(ResumedEvent())

    def emit_done(self, content: str) -> None:
        """Emit the terminal done marker with final assistant content.

        Emitted on no-tool-calls / all-failed / all-duplicate breaks, but NOT
        on maxTurns exhaustion.
        """
        self._emit(DoneEvent(content=content))

    def emit_error(self, message: str) -> None:
        """Emit the terminal error marker."""
        self._emit(ErrorEvent(message=message))

    def emit_result(self, result: dict[str, Any]) -> None:
        """Emit the terminal result summary (mirrors TS ``AgentResult``)."""
        self._emit(ResultEvent(**result))

    def emit_suggestions(self, mode: Literal["single", "multi"], items: list[str]) -> None:
        """Emit follow-up suggestion chips after the final assistant response.

        ``mode`` is ``"single"`` (click = send) or ``"multi"`` (toggle + Enter).
        Best-effort: callers should suppress exceptions so a failure here does
        not break the stream — the frontend simply falls back to static chips.
        """
        self._emit(SuggestionsEvent(mode=mode, items=items))

    def frame(self, event: Any) -> str:
        """Serialize a single event model into an SSE frame string.

        Exposed for callers that need to inspect a frame without sending it
        (e.g. logging or testing). The returned string is
        ``'data: <json>\\n\\n'`` with ``exclude_none`` applied.
        """
        body = event.model_dump_json(exclude_none=True)
        return f"data: {body}\n\n"
