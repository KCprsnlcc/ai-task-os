"""Tests for the SSEEventEmitter wire format and event shapes.

The wire format is 'data: <json>\\n\\n' (UTF-8) with exclude_none on every
event so optional fields (e.g. message on tool events) are omitted when None.
"""

import json

from agent.schemas.events import (
    DoneEvent,
    ErrorEvent,
    PausedEvent,
    ResultEvent,
    ResumedEvent,
    SuggestionsEvent,
    TextEvent,
    ToolEvent,
)
from agent.sse_emitter import SSEEventEmitter


def test_text_event_frame_format() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_text("Hello")
    assert out == ['data: {"type":"text","delta":"Hello"}\n\n']


def test_thinking_event_frame_format() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_thinking("I should create a task.")
    assert out == ['data: {"type":"thinking","delta":"I should create a task."}\n\n']


def test_tool_event_omits_message_when_none() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_tool("create_task", "validated")
    assert json.loads(out[0].removeprefix("data: ").strip()) == {
        "type": "tool",
        "toolName": "create_task",
        "status": "validated",
    }


def test_tool_event_includes_message_when_given() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_tool("create_task", "failed", "boom")
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["message"] == "boom"


def test_result_event_shape() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_result(
        {
            "assistantText": "Done.",
            "toolCalls": [],
            "executionResults": [],
            "correlationId": "c1",
            "turns": 1,
            "model": "m",
        }
    )
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["type"] == "result"
    assert body["assistantText"] == "Done."


def test_paused_event_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_paused()
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {"type": "paused", "reason": "tool_calls"}


def test_resumed_event_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_resumed()
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {"type": "resumed"}


def test_done_event_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_done("final content")
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {"type": "done", "content": "final content"}


def test_error_event_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_error("kaboom")
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {"type": "error", "message": "kaboom"}


def test_result_event_omits_optional_token_fields_when_none() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_result(
        {
            "assistantText": "Done.",
            "toolCalls": [],
            "executionResults": [],
            "correlationId": "c1",
            "turns": 1,
            "model": "m",
        }
    )
    body = json.loads(out[0].removeprefix("data: ").strip())
    # Optional telemetry fields must be absent when not provided.
    assert "promptTokenCount" not in body
    assert "completionTokenCount" not in body
    assert "totalTokenCount" not in body
    assert "estimatedCostUsd" not in body


def test_result_event_includes_optional_token_fields_when_given() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_result(
        {
            "assistantText": "Done.",
            "toolCalls": [],
            "executionResults": [],
            "correlationId": "c1",
            "turns": 1,
            "model": "m",
            "promptTokenCount": 10,
            "completionTokenCount": 5,
            "totalTokenCount": 15,
            "estimatedCostUsd": 0.001,
        }
    )
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["promptTokenCount"] == 10
    assert body["completionTokenCount"] == 5
    assert body["totalTokenCount"] == 15
    assert body["estimatedCostUsd"] == 0.001


def test_event_models_exclude_none_dumps() -> None:
    # Direct model checks: exclude_none must drop None message on ToolEvent.
    assert ToolEvent(toolName="t", status="success").model_dump(exclude_none=True) == {
        "type": "tool",
        "toolName": "t",
        "status": "success",
    }
    assert ToolEvent(toolName="t", status="failed", message="x").model_dump(exclude_none=True) == {
        "type": "tool",
        "toolName": "t",
        "status": "failed",
        "message": "x",
    }


def test_event_model_defaults() -> None:
    assert TextEvent(delta="d").type == "text"
    assert PausedEvent().reason == "tool_calls"
    assert ResumedEvent().type == "resumed"
    assert DoneEvent(content="c").type == "done"
    assert ErrorEvent(message="m").type == "error"
    r = ResultEvent(assistantText="a", correlationId="c", turns=1, model="m")
    assert r.toolCalls == []
    assert r.executionResults == []
    assert r.promptTokenCount is None


def test_frames_use_double_newline_terminator() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_text("a")
    em.emit_text("b")
    # Each frame ends with exactly two newlines.
    assert out[0].endswith("\n\n")
    assert out[1].endswith("\n\n")
    # No extra CRLF / leading whitespace.
    assert out[0].startswith("data: ")


def test_suggestions_event_single_mode_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_suggestions("single", ["high", "medium", "low"])
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body == {
        "type": "suggestions",
        "mode": "single",
        "items": ["high", "medium", "low"],
    }


def test_suggestions_event_multi_mode_frame() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_suggestions("multi", ["add due date", "set priority"])
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["type"] == "suggestions"
    assert body["mode"] == "multi"
    assert body["items"] == ["add due date", "set priority"]


def test_suggestions_event_model_defaults() -> None:
    e = SuggestionsEvent(mode="single", items=["a"])
    assert e.type == "suggestions"
    assert e.mode == "single"
    assert e.items == ["a"]
