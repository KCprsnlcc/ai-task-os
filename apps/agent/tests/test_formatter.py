"""Tests for the ResponseFormatter port (formatter.py)."""

from __future__ import annotations

from agent.formatter import OUT_OF_SCOPE_MESSAGE, REFUSAL_PATTERNS, ResponseFormatter


def test_out_of_scope_message_verbatim() -> None:
    assert OUT_OF_SCOPE_MESSAGE == (
        "I can only operate your tasks — create, organize, complete, delete, and summarize them. "
        'Try "Create a task to finish my proposal tomorrow at 3 PM" or '
        '"Delete every completed task".'
    )


def test_out_of_scope_replaces_refusal() -> None:
    f = ResponseFormatter()
    assert f.format("I'm unable to assist with that.", []) == OUT_OF_SCOPE_MESSAGE


def test_refusal_patterns_match() -> None:
    import re

    text = "I cannot assist with that"
    assert any(re.search(p, text) for p in REFUSAL_PATTERNS)


def test_failures_listed() -> None:
    f = ResponseFormatter()
    res = [{"ok": False, "toolName": "create_task", "error": "bad"}]
    out = f.format("", res)
    assert "1 problem" in out
    assert "create_task" in out
    assert "bad" in out


def test_multiple_failures_listed() -> None:
    f = ResponseFormatter()
    res = [
        {"ok": False, "toolName": "create_task", "error": "bad"},
        {"ok": False, "toolName": "get_tasks", "error": "boom"},
    ]
    out = f.format("", res)
    assert "2 problem" in out
    assert "create_task" in out
    assert "get_tasks" in out


def test_synthesises_create_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "create_task", "result": {"task": {"title": "X"}}}]
    out = f.format("", res)
    assert 'Created task "X"' in out


def test_synthesises_update_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "update_task", "result": {}}]
    out = f.format("", res)
    assert "Updated task." in out


def test_synthesises_delete_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "delete_task", "result": {}}]
    out = f.format("", res)
    assert "Deleted task." in out


def test_synthesises_complete_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "complete_task", "result": {}}]
    out = f.format("", res)
    assert "Marked task complete." in out


def test_synthesises_uncomplete_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "uncomplete_task", "result": {}}]
    out = f.format("", res)
    assert "Marked task active." in out


def test_synthesises_archive_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "archive_task", "result": {}}]
    out = f.format("", res)
    assert "Archived task." in out


def test_synthesises_restore_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "restore_task", "result": {}}]
    out = f.format("", res)
    assert "Restored task." in out


def test_synthesises_duplicate_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "duplicate_task", "result": {}}]
    out = f.format("", res)
    assert "Duplicated task." in out


def test_synthesises_bulk_complete_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_complete", "result": {"updated": 5}}]
    out = f.format("", res)
    assert "Marked 5 task(s) complete." in out


def test_synthesises_bulk_delete_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_delete", "result": {"deleted": 3}}]
    out = f.format("", res)
    assert "Deleted 3 task(s)." in out


def test_synthesises_bulk_archive_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_archive", "result": {"updated": 2}}]
    out = f.format("", res)
    assert "Archived 2 task(s)." in out


def test_synthesises_bulk_assign_labels_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_assign_labels", "result": {"updated": 4}}]
    out = f.format("", res)
    assert "Labelled 4 task(s)." in out


def test_synthesises_bulk_change_category_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_change_category", "result": {"updated": 7}}]
    out = f.format("", res)
    assert "Moved 7 task(s) to a new category." in out


def test_synthesises_bulk_change_priority_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "bulk_change_priority", "result": {"updated": 6}}]
    out = f.format("", res)
    assert "Changed priority on 6 task(s)." in out


def test_unknown_tool_returns_empty_summary() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "unknown_tool", "result": {}}]
    out = f.format("", res)
    assert out == "Done."


def test_model_content_preferred_when_present() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "create_task", "result": {"task": {"title": "X"}}}]
    out = f.format("I created your task.", res)
    assert out == "I created your task."


def test_empty_results_and_empty_content_returns_done() -> None:
    f = ResponseFormatter()
    out = f.format("", [])
    assert out == "Done."


def test_long_response_not_treated_as_refusal() -> None:
    f = ResponseFormatter()
    long_text = "I'm unable to assist with that. " + "x" * 300
    out = f.format(long_text, [])
    assert out == long_text.strip()


def test_refusal_with_results_not_replaced() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "create_task", "result": {"task": {"title": "X"}}}]
    out = f.format("I'm unable to assist with that.", res)
    # Failures take priority, then model content; refusal only when no results.
    assert out == "I'm unable to assist with that."
