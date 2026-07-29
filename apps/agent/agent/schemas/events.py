"""SSE event models matching the TS StreamingEvent union + terminal result.

These Pydantic v2 models are the wire contract consumed unchanged by the React
frontend (apps/web agent-store.applyEvent and agent-client.runAgentStream).
Every event is serialized with ``model_dump(exclude_none=True)`` so optional
fields (e.g. ``message`` on tool events, telemetry fields on the result) are
omitted when ``None``.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class TextEvent(BaseModel):
    """Incremental assistant text delta."""

    type: Literal["text"] = "text"
    delta: str


class ThinkingEvent(BaseModel):
    """Chain-of-thought reasoning step emitted before the agent acts.

    Shows the user the agent's reasoning process — what it understands from
    the conversation, what it plans to do, and why. Emitted by the ``think``
    graph node before ``call_model`` so the UI can render a collapsible
    "Thinking" section.
    """

    type: Literal["thinking"] = "thinking"
    delta: str


class PausedEvent(BaseModel):
    """Agent paused awaiting tool approval/execution."""

    type: Literal["paused"] = "paused"
    reason: Literal["tool_calls"] = "tool_calls"


class ToolEvent(BaseModel):
    """A tool lifecycle progress update."""

    type: Literal["tool"] = "tool"
    toolName: str
    status: Literal["validated", "executing", "success", "failed"]
    message: str | None = None


class ResumedEvent(BaseModel):
    """Agent resumed after tool execution."""

    type: Literal["resumed"] = "resumed"


class DoneEvent(BaseModel):
    """Terminal stream marker with final assistant content.

    Emitted on no-tool-calls / all-failed / all-duplicate breaks, but NOT on
    maxTurns exhaustion.
    """

    type: Literal["done"] = "done"
    content: str


class ErrorEvent(BaseModel):
    """Terminal stream marker for an unrecoverable error."""

    type: Literal["error"] = "error"
    message: str


class ResultEvent(BaseModel):
    """Terminal result summary mirroring the TS ``AgentResult`` shape."""

    type: Literal["result"] = "result"
    assistantText: str
    toolCalls: list[Any] = Field(default_factory=list)
    executionResults: list[Any] = Field(default_factory=list)
    correlationId: str
    turns: int
    model: str
    promptTokenCount: int | None = None
    completionTokenCount: int | None = None
    totalTokenCount: int | None = None
    estimatedCostUsd: float | None = None


class SuggestionsEvent(BaseModel):
    """Follow-up suggestion chips emitted after the final assistant response.

    Carries 2-4 short suggested next-user-messages plus a mode that tells the
    frontend how to render them: ``single`` (click = send immediately) for
    distinct-choice questions, ``multi`` (toggle + Enter) for combinable
    answers. Ephemeral — never persisted; the frontend falls back to static
    chips when absent.
    """

    type: Literal["suggestions"] = "suggestions"
    mode: Literal["single", "multi"]
    items: list[str]
