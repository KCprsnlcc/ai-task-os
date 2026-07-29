"""Bulk operation tools: create, complete, delete, archive, assign labels, change category/priority.

Six of these (bulk_complete, bulk_delete, bulk_archive, bulk_assign_labels,
bulk_change_category, bulk_change_priority) are ported verbatim from
``packages/shared/src/ai/tools/bulk.ts``. ``bulk_create`` is not present in
the TS ``allTools`` registry but is required by the task plan to reach the
24-tool total (see the task brief's ``ALL_TOOL_SPECS`` list); it follows the
same pattern as the other bulk tools (``bulk`` permission, iterates
``create_task`` per item, returns ``{ created: count }``).
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, TaskCreateInput
from agent.tools.base import ToolContext, ToolSpec


class BulkCreateInput(BaseModel):
    """``{ tasks: TaskCreateInput[] (min 1, max 500) }`` — plan-defined."""

    tasks: list[TaskCreateInput] = Field(min_length=1, max_length=500)


class IdsInput(BaseModel):
    """Shared ``{ ids: string[] (min 1, max 500) }`` schema (Zod ``IdsSchema``)."""

    ids: list[str] = Field(min_length=1, max_length=500)


class LabelsInput(IdsInput):
    """IdsSchema.extend({ labels: string[] (min 1) })."""

    labels: list[str] = Field(min_length=1)


class CategoryInput(IdsInput):
    """IdsSchema.extend({ categoryId: string | null })."""

    categoryId: str | None = None


class PriorityInput(IdsInput):
    """IdsSchema.extend({ priority: Priority })."""

    priority: Priority


async def _bulk_create(args: BulkCreateInput, ctx: ToolContext) -> dict[str, int]:
    count = 0
    for item in args.tasks:
        await ctx.service.create_task(ctx.user_id, item.model_dump())
        count += 1
    return {"created": count}


async def _bulk_complete(args: IdsInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_complete(ctx.user_id, args.ids)


async def _bulk_delete(args: IdsInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_delete(ctx.user_id, args.ids)


async def _bulk_archive(args: IdsInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_archive(ctx.user_id, args.ids)


async def _bulk_assign_labels(args: LabelsInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_assign_labels(ctx.user_id, args.ids, args.labels)


async def _bulk_change_category(args: CategoryInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_change_category(ctx.user_id, args.ids, args.categoryId)


async def _bulk_change_priority(args: PriorityInput, ctx: ToolContext) -> dict[str, int]:
    return await ctx.service.bulk_change_priority(ctx.user_id, args.ids, args.priority)


bulk_create_spec = ToolSpec(
    name="bulk_create",
    description=(
        "Create multiple tasks at once. Pass an array of task inputs (each with "
        'at least a title). Use priority "urgent"|"high"|"medium"|"low".'
    ),
    permission=ToolPermission.bulk,
    input_model=BulkCreateInput,
    output_model=None,
    examples=['bulk_create({ tasks: [{ title: "A" }, { title: "B" }] })'],
    retry={"maxAttempts": 2, "backoffMs": 300},
    execute=_bulk_create,
)

bulk_complete_spec = ToolSpec(
    name="bulk_complete",
    description="Mark multiple tasks as completed by id. Use after get_tasks to collect ids.",
    permission=ToolPermission.bulk,
    input_model=IdsInput,
    output_model=None,
    examples=['bulk_complete({ ids: ["a","b","c"] })'],
    retry={"maxAttempts": 2, "backoffMs": 300},
    execute=_bulk_complete,
)

bulk_delete_spec = ToolSpec(
    name="bulk_delete",
    description=(
        "Permanently delete multiple tasks by id. Irreversible. Requires "
        "confirmation unless policy allows destructive ops."
    ),
    permission=ToolPermission.destructive,
    input_model=IdsInput,
    output_model=None,
    examples=['bulk_delete({ ids: ["a","b"] })'],
    retry={"maxAttempts": 1, "backoffMs": 0},
    execute=_bulk_delete,
)

bulk_archive_spec = ToolSpec(
    name="bulk_archive",
    description="Archive multiple tasks by id. Reversible via restore_task.",
    permission=ToolPermission.bulk,
    input_model=IdsInput,
    output_model=None,
    examples=['bulk_archive({ ids: ["a","b"] })'],
    retry={"maxAttempts": 2, "backoffMs": 300},
    execute=_bulk_archive,
)

bulk_assign_labels_spec = ToolSpec(
    name="bulk_assign_labels",
    description="Assign labels to multiple tasks by id.",
    permission=ToolPermission.bulk,
    input_model=LabelsInput,
    output_model=None,
    examples=['bulk_assign_labels({ ids: ["a","b"], labels: ["finance"] })'],
    retry=None,
    execute=_bulk_assign_labels,
)

bulk_change_category_spec = ToolSpec(
    name="bulk_change_category",
    description="Move multiple tasks into a category (pass null to clear).",
    permission=ToolPermission.bulk,
    input_model=CategoryInput,
    output_model=None,
    examples=['bulk_change_category({ ids: ["a","b"], categoryId: "work" })'],
    retry=None,
    execute=_bulk_change_category,
)

bulk_change_priority_spec = ToolSpec(
    name="bulk_change_priority",
    description="Change the priority of multiple tasks.",
    permission=ToolPermission.bulk,
    input_model=PriorityInput,
    output_model=None,
    examples=['bulk_change_priority({ ids: ["a","b"], priority: "urgent" })'],
    retry=None,
    execute=_bulk_change_priority,
)
