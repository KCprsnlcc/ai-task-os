"""ContextBuilder — turn a MemorySnapshot into the final message list.

Architecture
------------
Single concern: turn a ``MemorySnapshot`` into the final ``list[BaseMessage]``
array sent to the model, including the system prompt, long-context summary,
application-state context, and recent errors. It does NOT call the model.

Ported verbatim in behaviour from
``packages/shared/src/ai/context/context-builder.ts``. The system message is
assembled by joining several ``##``-headed sections with newlines, then the
snapshot's message list (already converted to LangChain ``BaseMessage``
instances by ``MemoryManager.snapshot``) is appended verbatim.
"""

from __future__ import annotations

import json

from langchain_core.messages import BaseMessage, SystemMessage

from agent.memory import MemorySnapshot


class ContextBuilder:
    """Assemble the final ``list[BaseMessage]`` from a ``MemorySnapshot``."""

    def build(self, snapshot: MemorySnapshot) -> list[BaseMessage]:
        """Return the system message followed by the snapshot messages."""
        system_parts: list[str] = [snapshot.system]

        if snapshot.long_context_summary:
            system_parts.append(
                f"\n## Prior conversation summary\n{snapshot.long_context_summary}",
            )

        app_ctx = self._render_application_context(snapshot)
        if app_ctx:
            system_parts.append(f"\n## Current application state\n{app_ctx}")

        if snapshot.recent_errors:
            system_parts.append(
                "\n## Recent errors to avoid repeating\n- " + "\n- ".join(snapshot.recent_errors),
            )

        if snapshot.preferences:
            system_parts.append(
                f"\n## User preferences\nTheme: {snapshot.preferences.theme}. "
                f"Default priority: {snapshot.preferences.defaultPriority}. "
                f"Default view: {snapshot.preferences.defaultView}.",
            )

        system_message = SystemMessage(content="\n".join(system_parts))
        return [system_message, *snapshot.messages]

    def _render_application_context(self, snapshot: MemorySnapshot) -> str:
        """Render the application-state context block.

        Mirrors ``renderApplicationContext``: current date, current screen,
        active filters (JSON), selected task id, and the 5 most recent tool
        calls. The current date is injected in the server's local time so the
        model can resolve relative dates ("tomorrow", "Nov 29", "3 PM") into
        the correct local ISO 8601 datetime — NOT UTC — as instructed by
        system prompt rule #2.
        """
        lines: list[str] = []
        from datetime import datetime as _dt

        now_local = _dt.now()  # server local time (matches the user's wall clock)
        tz_name = now_local.strftime("%Z") or "local"
        lines.append(
            f"Current date (local {tz_name}): {now_local.strftime('%Y-%m-%d %H:%M %A')} — "
            f"resolve all relative dates and times in LOCAL time, not UTC."
        )
        lines.append(f"Current screen: {snapshot.application.currentScreen}")
        if snapshot.application.currentFilters:
            lines.append(
                "Active filters: " + json.dumps(snapshot.application.currentFilters),
            )
        if snapshot.application.selectedTaskId:
            lines.append(
                f"Selected task id: {snapshot.application.selectedTaskId}",
            )
        if snapshot.recent_tool_calls:
            recent = "; ".join(
                f"{c.toolName}({json.dumps(c.arguments)}) -> {c.status}"
                for c in snapshot.recent_tool_calls[-5:]
            )
            lines.append(f"Recent tool calls: {recent}")
        return "\n".join(lines)
