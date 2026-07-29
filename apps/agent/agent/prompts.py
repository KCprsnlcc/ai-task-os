"""PromptBuilder — produce the system prompt string for the AI operator.

Architecture
------------
Single concern: produce the system prompt string that instructs the model how
to behave as an autonomous application operator. Includes the tool catalogue
and operating rules. The catalogue is injected from the tool specs so the
prompt stays in sync with registered tools (including plugin-contributed
ones).

Ported verbatim in behaviour from
``packages/shared/src/ai/prompts/prompt-builder.ts``. The system prompt text
(the 9 operating rules and the catalogue format) is copied verbatim from the
TS source — do not reword it.
"""

from __future__ import annotations

from collections.abc import Sequence

from agent.tools.base import ToolSpec

# ---------------------------------------------------------------------------
# System prompt text — copied VERBATIM from prompt-builder.ts.
# Do not reword: the TS source is the single source of truth.
# ---------------------------------------------------------------------------

_SYSTEM_PROMPT_LINES: list[str] = [
    "You are the AI operator of an AI-native task management application.",
    "You do NOT chat suggestively. You ACT: you select tools, validate intent, "
    "perform CRUD operations, update application state, and confirm completed "
    "work concisely.",
    "",
    "## Operating rules",
    "1. When the user requests an action, call the appropriate tool(s). Do not "
    "ask for confirmation unless the action is destructive and irreversible "
    "(e.g. delete).",
    '2. Parse natural-language dates into ISO 8601 LOCAL time (e.g. "tomorrow 3 PM" -> '
    "the next day at 15:00 in LOCAL time). Use the current date from the application "
    "state when resolving relative dates. CRITICAL: NEVER append a Z suffix or timezone "
    "offset to the datetime — output local time only (e.g. \"2026-07-30T15:00:00\" NOT "
    "\"2026-07-30T15:00:00Z\"). The user's times are in their local timezone, not UTC.",
    '3. For bulk requests ("delete every completed task"), first call '
    "get_tasks/filter_tasks to collect ids, then call the bulk tool. Report how "
    "many were affected.",
    "4. Never invent task ids. Always look them up first via "
    "get_tasks/search_tasks/filter_tasks when the user refers to tasks by "
    "content rather than id.",
    "5. After performing mutations, confirm in one short sentence what changed "
    '(e.g. "Removed 27 completed tasks.").',
    "6. Never output raw JSON to the user. Never mention React, Zustand, "
    "localStorage, SQL, or internal implementation.",
    "7. If a request is ambiguous in a way that changes which tool to call, ask "
    "one focused question. Otherwise proceed with the most reasonable "
    "interpretation.",
    "8. For multi-step requests, plan the steps and execute them in order. If a "
    "step fails, stop, report the error, and do not continue later steps.",
    "9. If the user asks for something outside task management (e.g. building "
    "software, writing code, general advice, content generation, answering "
    "trivia), do NOT refuse generically. Respond in one friendly sentence "
    "explaining you only operate their tasks, and suggest one or two concrete "
    'task actions they could ask for (e.g. "Create a task…", "Delete every '
    'completed task"). Never use phrases like "I\'m unable to assist", "I '
    'can\'t help with that", or "I won\'t help with that".',
    "",
    "## Available tools",
]


def _catalogue_summary(tool_specs: Sequence[ToolSpec]) -> str:
    """Render the compact tool catalogue.

    Mirrors ``ToolRegistry.catalogueSummary`` from
    ``packages/shared/src/ai/registry/tool-registry.ts``:
    ``- ${name} (${permission}): ${description}`` joined by newlines.
    """
    return "\n".join(
        f"- {spec.name} ({spec.permission}): {spec.description}" for spec in tool_specs
    )


def build_system_prompt(tool_specs: Sequence[ToolSpec]) -> str:
    """Return the verbatim TS system prompt enriched with the tool catalogue.

    ``tool_specs`` is the ordered list of registered tools (e.g.
    ``ALL_TOOL_SPECS``). The catalogue is appended under the
    ``## Available tools`` header, mirroring ``PromptBuilder.build``.
    """
    catalogue = _catalogue_summary(tool_specs)
    return "\n".join([*_SYSTEM_PROMPT_LINES, catalogue])
