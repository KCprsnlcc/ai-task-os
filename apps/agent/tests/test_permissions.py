"""Tests for the PermissionManager port (permissions.py)."""

from __future__ import annotations

from agent.permissions import DefaultPermissionManager, ToolPermission, default_policy


class _Tool:
    """Minimal tool stub exposing only the fields PermissionManager reads."""

    def __init__(self, name: str, permission: ToolPermission) -> None:
        self.name = name
        self.permission = permission


def test_default_policy_values() -> None:
    assert default_policy.allow_destructive is False
    assert default_policy.allow_bulk is True
    assert default_policy.bulk_max_entities == 100


def test_destructive_blocked_by_default() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("delete_task", ToolPermission.destructive), {"id": "x"})
    assert d.allowed is False
    assert d.requires_confirmation is True
    assert d.reason is not None
    assert "Destructive" in d.reason


def test_destructive_allowed_when_policy_allows() -> None:
    from agent.permissions import PermissionPolicy

    pm = DefaultPermissionManager(
        PermissionPolicy(allow_destructive=True, allow_bulk=True, bulk_max_entities=100)
    )
    d = pm.can_execute(_Tool("delete_task", ToolPermission.destructive), {"id": "x"})
    assert d.allowed is True
    assert d.requires_confirmation is True


def test_bulk_disabled_by_policy() -> None:
    from agent.permissions import PermissionPolicy

    pm = DefaultPermissionManager(
        PermissionPolicy(allow_destructive=False, allow_bulk=False, bulk_max_entities=100)
    )
    d = pm.can_execute(_Tool("bulk_delete", ToolPermission.bulk), {"ids": ["x"]})
    assert d.allowed is False
    assert d.requires_confirmation is None
    assert "Bulk" in (d.reason or "")


def test_bulk_over_limit_requires_confirmation() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("bulk_delete", ToolPermission.bulk), {"ids": ["x"] * 101})
    assert d.allowed is False
    assert d.requires_confirmation is True
    assert "101" in (d.reason or "")
    assert "100" in (d.reason or "")


def test_bulk_at_limit_allowed() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("bulk_complete", ToolPermission.bulk), {"ids": ["x"] * 100})
    assert d.allowed is True


def test_bulk_without_ids_allowed() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("bulk_complete", ToolPermission.bulk), {})
    assert d.allowed is True


def test_read_tool_allowed() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("get_tasks", ToolPermission.read), {})
    assert d.allowed is True
    assert d.requires_confirmation is None


def test_write_tool_allowed() -> None:
    pm = DefaultPermissionManager(default_policy)
    d = pm.can_execute(_Tool("create_task", ToolPermission.write), {"title": "x"})
    assert d.allowed is True
