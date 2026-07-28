"""Tests for the Validator port (validator.py)."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel

from agent.permissions import DefaultPermissionManager, ToolPermission, default_policy
from agent.validator import Validator


class _CreateInput(BaseModel):
    title: str
    priority: str = "medium"


class _ToolSpec:
    """Minimal tool spec: name, input_model, permission."""

    def __init__(self, name: str, input_model: type[BaseModel], permission: ToolPermission) -> None:
        self.name = name
        self.input_model = input_model
        self.permission = permission


def _registry() -> dict[str, _ToolSpec]:
    return {
        "create_task": _ToolSpec("create_task", _CreateInput, ToolPermission.write),
    }


def test_unknown_tool_returns_failure() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    r = v.validate("nope", {})
    assert r.ok is False
    assert "Unknown tool" in r.errors[0]


def test_valid_args_return_success() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    r = v.validate("create_task", {"title": "X"})
    assert r.ok is True
    assert r.args["title"] == "X"
    assert r.args["priority"] == "medium"  # default applied


def test_invalid_args_return_field_path_errors() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    r = v.validate("create_task", {})
    assert r.ok is False
    assert any("title" in e for e in r.errors)


def test_permission_denied_returns_failure_with_reason() -> None:
    from agent.permissions import PermissionPolicy

    pm = DefaultPermissionManager(
        PermissionPolicy(allow_destructive=False, allow_bulk=True, bulk_max_entities=100)
    )
    reg: dict[str, _ToolSpec] = {
        "delete_task": _ToolSpec("delete_task", _CreateInput, ToolPermission.destructive),
    }
    v = Validator(reg, pm)
    r = v.validate("delete_task", {"title": "X"})
    assert r.ok is False
    assert r.requires_confirmation is True
    assert any("Destructive" in e for e in r.errors)


def test_duplicate_call_within_turn_returns_failure() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    recent: set[str] = {'create_task:{"title":"X"}'}
    r = v.validate("create_task", {"title": "X"}, recent)
    assert r.ok is False
    assert any("Duplicate" in e for e in r.errors)


def test_validation_error_message_format() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    r = v.validate("create_task", {"title": 123})  # type: ignore[arg-type]
    assert r.ok is False
    # Pydantic error location joined by '.'
    assert any("title" in e for e in r.errors)


def test_success_carries_tool_and_args() -> None:
    v = Validator(_registry(), DefaultPermissionManager(default_policy))
    r = v.validate("create_task", {"title": "Y"})
    assert r.ok is True
    assert r.tool.name == "create_task"
    args: Any = r.args
    assert args["title"] == "Y"
