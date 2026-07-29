"""Tool catalogue — 24 task-management tools as ``ToolSpec`` objects.

Architecture
------------
Single concern: assemble the complete, ordered set of built-in tools.

Tools are declared once as ``ToolSpec`` objects (static, module-level) and
materialised into LangChain ``StructuredTool`` instances per run via
``build_tools(ctx)`` (defined in ``agent.tools.base``), because ``ToolContext``
is per-run (it carries the user id, the TaskService, and a correlation id).

``ALL_TOOL_SPECS`` is ordered to match the TS ``allTools`` registration order
from ``packages/shared/src/ai/tools/index.ts``, with ``bulk_create`` inserted
after ``duplicate_task`` to reach the 24-tool total required by the task plan
(see the task brief).
"""

from __future__ import annotations

from agent.tools.analysis import (
    estimate_duration_spec,
    filter_tasks_spec,
    schedule_tasks_spec,
    search_tasks_spec,
    sort_tasks_spec,
    suggest_priorities_spec,
    summarize_tasks_spec,
)
from agent.tools.base import ToolContext, ToolSpec, build_structured_tool, build_tools
from agent.tools.bulk import (
    bulk_archive_spec,
    bulk_assign_labels_spec,
    bulk_change_category_spec,
    bulk_change_priority_spec,
    bulk_complete_spec,
    bulk_create_spec,
    bulk_delete_spec,
)
from agent.tools.create_task import create_task_spec
from agent.tools.delete_task import delete_task_spec
from agent.tools.get_task import get_task_spec
from agent.tools.get_tasks import get_tasks_spec
from agent.tools.lifecycle import (
    archive_task_spec,
    complete_task_spec,
    duplicate_task_spec,
    restore_task_spec,
    uncomplete_task_spec,
)
from agent.tools.update_task import update_task_spec

__all__ = [
    "ALL_TOOL_SPECS",
    "ToolContext",
    "ToolSpec",
    "all_tool_names",
    "build_structured_tool",
    "build_tools",
]


ALL_TOOL_SPECS: list[ToolSpec] = [
    create_task_spec,
    get_task_spec,
    get_tasks_spec,
    update_task_spec,
    delete_task_spec,
    complete_task_spec,
    uncomplete_task_spec,
    archive_task_spec,
    restore_task_spec,
    duplicate_task_spec,
    bulk_create_spec,
    bulk_complete_spec,
    bulk_delete_spec,
    bulk_archive_spec,
    bulk_assign_labels_spec,
    bulk_change_category_spec,
    bulk_change_priority_spec,
    search_tasks_spec,
    filter_tasks_spec,
    sort_tasks_spec,
    summarize_tasks_spec,
    schedule_tasks_spec,
    suggest_priorities_spec,
    estimate_duration_spec,
]


def all_tool_names() -> list[str]:
    """Return the ordered list of all built-in tool names."""
    return [s.name for s in ALL_TOOL_SPECS]
