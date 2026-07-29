"""ResponseFormatter — turn execution results into a human-readable confirmation.

Architecture
------------
Single concern: turn execution results into a concise, human-readable
assistant confirmation string. Keeps the model's prose if it provided a good
one; otherwise synthesises a confirmation from the tool results.

Safety net: if no tools ran and the model emitted a generic policy refusal
(e.g. "I'm unable to assist with that."), replace it with a friendly,
in-product message that steers the user toward task actions. This guarantees
a branded response regardless of how the underlying model behaves.

Ported verbatim in behaviour from
``packages/shared/src/ai/formatter/response-formatter.ts``. The
``OUT_OF_SCOPE_MESSAGE`` and ``REFUSAL_PATTERNS`` are copied 1:1.
"""

from __future__ import annotations

import re
from typing import Any

# Friendly message shown when the request is outside task management.
# Copied VERBATIM from response-formatter.ts.
OUT_OF_SCOPE_MESSAGE = (
    "I can only operate your tasks — create, organize, complete, delete, and summarize them. "
    'Try "Create a task to finish my proposal tomorrow at 3 PM" or '
    '"Delete every completed task".'
)

# Patterns that indicate a generic policy refusal. Kept narrow (full-phrase
# matches) to avoid false-positives on legitimate task-related prose that
# happens to contain the word "unable" etc.
# Copied VERBATIM (as Python re patterns) from response-formatter.ts.
REFUSAL_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"i'?m unable to assist", re.IGNORECASE),
    re.compile(r"i cannot assist with that", re.IGNORECASE),
    re.compile(r"i can'?t help with that", re.IGNORECASE),
    re.compile(r"i won'?t help with that", re.IGNORECASE),
    re.compile(r"i am unable to (?:help|assist|complete|fulfill)", re.IGNORECASE),
    re.compile(r"i cannot (?:help|assist|complete|fulfill)", re.IGNORECASE),
    re.compile(r"as an? ai,? i (?:can'?t|cannot|am unable to)", re.IGNORECASE),
]


def _is_refusal(text: str) -> bool:
    trimmed = text.strip()
    if len(trimmed) == 0:
        return False
    # Only treat short, refusal-only responses as refusals. A long message that
    # happens to contain a refusal phrase elsewhere is not a pure refusal.
    if len(trimmed) > 240:
        return False
    return any(p.search(trimmed) for p in REFUSAL_PATTERNS)


class ResponseFormatter:
    """Format execution results into a concise confirmation string."""

    def format(self, model_content: str, results: list[dict[str, Any]]) -> str:
        failures = [r for r in results if not r.get("ok", False)]
        if failures:
            msgs = "\n".join(f"- {f['toolName']}: {f.get('error', '')}" for f in failures)
            return f"I ran into {len(failures)} problem(s):\n{msgs}"

        # Safety net: no tools ran and the model emitted a generic refusal.
        # Replace with the friendly in-product out-of-scope message.
        if len(results) == 0 and _is_refusal(model_content):
            return OUT_OF_SCOPE_MESSAGE

        # If the model already wrote a confirmation, prefer it (trimmed).
        if model_content.strip():
            return model_content.strip()

        # Otherwise synthesise a confirmation from the results.
        lines = [self._summarise_result(r) for r in results]
        non_empty = [ln for ln in lines if ln]
        if not non_empty:
            return "Done."
        return " ".join(non_empty)

    def _summarise_result(self, r: dict[str, Any]) -> str:
        if not r.get("ok", False):
            return ""
        res = r.get("result")
        res_map: dict[str, Any] = res if isinstance(res, dict) else {}
        tool_name = r.get("toolName", "")
        if tool_name == "create_task":
            task = res_map.get("task")
            title = task.get("title") if isinstance(task, dict) else None
            return f'Created task "{title or "untitled"}".'
        if tool_name == "update_task":
            return "Updated task."
        if tool_name == "delete_task":
            return "Deleted task."
        if tool_name == "complete_task":
            return "Marked task complete."
        if tool_name == "uncomplete_task":
            return "Marked task active."
        if tool_name == "archive_task":
            return "Archived task."
        if tool_name == "restore_task":
            return "Restored task."
        if tool_name == "duplicate_task":
            return "Duplicated task."
        if tool_name == "bulk_complete":
            return f"Marked {res_map.get('updated', 0)} task(s) complete."
        if tool_name == "bulk_delete":
            return f"Deleted {res_map.get('deleted', 0)} task(s)."
        if tool_name == "bulk_archive":
            return f"Archived {res_map.get('updated', 0)} task(s)."
        if tool_name == "bulk_assign_labels":
            return f"Labelled {res_map.get('updated', 0)} task(s)."
        if tool_name == "bulk_change_category":
            return f"Moved {res_map.get('updated', 0)} task(s) to a new category."
        if tool_name == "bulk_change_priority":
            return f"Changed priority on {res_map.get('updated', 0)} task(s)."
        # Read/analysis tools: the model is expected to narrate; return empty.
        return ""
