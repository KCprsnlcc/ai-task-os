"""PermissionManager — decide whether a tool+args may execute under policy.

Architecture
------------
Single concern: decide whether a tool+args may execute under the current
policy. Does NOT execute tools. Returns a decision that may require user
confirmation for destructive / large bulk operations.

Ported verbatim in behaviour from
``packages/shared/src/ai/permissions/permission-manager.ts``.

The ``ToolPermission`` enum is defined here (rather than in a separate
``tools/base`` module) so that Task 7 (tools) can import it without a
circular dependency. Tools re-export it from ``agent.tools.base``.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Any, Protocol


class ToolPermission(StrEnum):
    """Permission tier for a tool, mirroring the TS ``ToolPermission`` union."""

    read = "read"  # no state mutation
    write = "write"  # single-entity mutation
    bulk = "bulk"  # multi-entity mutation
    destructive = "destructive"  # irreversible (delete)


@dataclass(frozen=True)
class PermissionPolicy:
    """Policy knobs controlling destructive / bulk execution."""

    allow_destructive: bool
    allow_bulk: bool
    bulk_max_entities: int


@dataclass(frozen=True)
class PermissionDecision:
    """Result of a permission check."""

    allowed: bool
    reason: str | None = None
    requires_confirmation: bool | None = None


class ToolLike(Protocol):
    """Structural shape PermissionManager reads from a tool."""

    name: str
    permission: ToolPermission


class PermissionManager(Protocol):
    """Interface mirroring the TS ``PermissionManager``."""

    policy: PermissionPolicy

    def can_execute(self, tool: ToolLike, args: Any) -> PermissionDecision: ...


class DefaultPermissionManager:
    """Default policy-driven permission manager (ported from TS)."""

    def __init__(self, policy: PermissionPolicy) -> None:
        self.policy = policy

    def can_execute(self, tool: ToolLike, args: Any) -> PermissionDecision:
        if tool.permission == ToolPermission.destructive and not self.policy.allow_destructive:
            return PermissionDecision(
                allowed=False,
                requires_confirmation=True,
                reason=f'Destructive tool "{tool.name}" requires confirmation.',
            )
        if tool.permission == ToolPermission.destructive and self.policy.allow_destructive:
            return PermissionDecision(
                allowed=True,
                requires_confirmation=True,
                reason="Destructive op; auto-confirmed by policy.",
            )
        if tool.permission == ToolPermission.bulk and not self.policy.allow_bulk:
            return PermissionDecision(
                allowed=False,
                reason="Bulk operations are disabled in the current policy.",
            )
        if tool.permission == ToolPermission.bulk:
            ids = _extract_ids(args)
            count = len(ids) if isinstance(ids, list) else 0
            if count > self.policy.bulk_max_entities:
                return PermissionDecision(
                    allowed=False,
                    requires_confirmation=True,
                    reason=(
                        f"Bulk op affects {count} entities "
                        f"(max {self.policy.bulk_max_entities}); confirmation required."
                    ),
                )
        return PermissionDecision(allowed=True)


def _extract_ids(args: Any) -> Any:
    """Return ``args['ids']`` if args is a mapping, else ``None``."""
    if isinstance(args, dict):
        return args.get("ids")
    return None


default_policy = PermissionPolicy(
    allow_destructive=False,
    allow_bulk=True,
    bulk_max_entities=100,
)
