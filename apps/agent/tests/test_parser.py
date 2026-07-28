"""Tests for the response parser port (parser.py)."""

from __future__ import annotations

from langchain_core.messages import AIMessage

from agent.parser import parse_response


def test_parse_extracts_tool_calls() -> None:
    msg = AIMessage(
        content="",
        tool_calls=[
            {"id": "c1", "name": "create_task", "args": {"title": "X"}},
            {"id": "c2", "name": "get_tasks", "args": {"status": "active"}},
        ],
    )
    out = parse_response(msg)
    assert out.content == ""
    assert len(out.tool_calls) == 2
    assert out.tool_calls[0].id == "c1"
    assert out.tool_calls[0].name == "create_task"
    assert out.tool_calls[0].arguments == {"title": "X"}
    assert out.tool_calls[0].raw_arguments == '{"title": "X"}'
    assert out.tool_calls[0].parse_error is None


def test_parse_empty_tool_calls() -> None:
    msg = AIMessage(content="Hello there", tool_calls=[])
    out = parse_response(msg)
    assert out.content == "Hello there"
    assert out.tool_calls == []


def test_parse_no_tool_calls_attribute() -> None:
    msg = AIMessage(content="Just prose")
    out = parse_response(msg)
    assert out.content == "Just prose"
    assert out.tool_calls == []


def test_parse_preserves_raw_arguments_for_dedup() -> None:
    msg = AIMessage(
        content="",
        tool_calls=[{"id": "c1", "name": "create_task", "args": {"title": "X"}}],
    )
    out = parse_response(msg)
    # raw_arguments should be a deterministic JSON string for dedup parity
    assert out.tool_calls[0].raw_arguments == '{"title": "X"}'


def test_parse_empty_args_become_empty_dict() -> None:
    msg = AIMessage(
        content="",
        tool_calls=[{"id": "c1", "name": "get_tasks", "args": {}}],
    )
    out = parse_response(msg)
    assert out.tool_calls[0].arguments == {}
    assert out.tool_calls[0].raw_arguments == "{}"
