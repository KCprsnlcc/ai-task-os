"""Tests for the ErrorRecovery port (error_recovery.py)."""

from __future__ import annotations

from agent.error_recovery import ErrorRecovery, ExecutionResult, ParsedToolCall


def _call(name: str = "create_task") -> ParsedToolCall:
    return ParsedToolCall(id="c1", name=name, arguments={}, raw_arguments="{}", parse_error=None)


def test_success_returns_report_and_continue() -> None:
    er = ErrorRecovery()
    result: ExecutionResult = {
        "ok": True,
        "toolName": "create_task",
        "args": {},
        "result": {"task": {"title": "X"}},
        "durationMs": 5,
        "attempts": 1,
    }
    action = er.classify(result, _call())
    assert action["kind"] == "report_and_continue"
    assert action["message"] == ""


def test_validation_failure_returns_retry_with_feedback() -> None:
    er = ErrorRecovery()
    result: ExecutionResult = {
        "ok": False,
        "toolName": "create_task",
        "args": {},
        "error": "title: Field required",
        "durationMs": 0,
        "attempts": 0,
        "validationErrors": ["title: Field required"],
    }
    action = er.classify(result, _call())
    assert action["kind"] == "retry_with_feedback"
    assert "create_task" in action["feedback"]
    assert "title: Field required" in action["feedback"]
    assert action["call"].name == "create_task"


def test_execution_failure_returns_report_and_continue() -> None:
    er = ErrorRecovery()
    result: ExecutionResult = {
        "ok": False,
        "toolName": "get_tasks",
        "args": {},
        "error": "network down",
        "durationMs": 100,
        "attempts": 3,
    }
    action = er.classify(result, _call("get_tasks"))
    assert action["kind"] == "report_and_continue"
    assert "get_tasks" in action["message"]
    assert "network down" in action["message"]
