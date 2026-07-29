"""LLM clients — MockLLM (deterministic port) and OpenRouter via ChatOpenAI.

Architecture
------------
This module provides two LLM boundaries used by the LangGraph agent:

* ``MockLLM`` — a deterministic, offline chat model ported from the TypeScript
  ``MockLLMClient`` (``packages/shared/src/ai/client/mock-client.ts``). It
  inspects the last ``HumanMessage`` and emits canned tool calls / final prose
  responses with zero configuration. This is what makes the agent harness
  runnable in dev and tests without an API key.
* ``build_llm(settings)`` — constructs a real ``ChatOpenAI`` pointed at
  OpenRouter for production use.

``MockLLM`` subclasses ``BaseChatModel`` so it integrates natively with
LangGraph nodes and LangChain runnables, while keeping the exact intent
matchers, date helpers, and final-response strings of the TS mock so dev
parity is preserved.
"""

from __future__ import annotations

import math
import re
from datetime import datetime
from typing import Any, cast

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_openai import ChatOpenAI
from pydantic import Field, SecretStr
from typing_extensions import override

from agent.config import Settings

# ---------------------------------------------------------------------------
# Constants — mirror the TS mock verbatim.
# ---------------------------------------------------------------------------

MODEL_NAME = "mock/gpt-4o-mini"

OUT_OF_SCOPE_MESSAGE = (
    "I can only operate your tasks — create, organize, complete, delete, and summarize them. "
    'Try "Create a task to finish my proposal tomorrow at 3 PM" or '
    '"Delete every completed task".'
)

GREETING_MESSAGE = "How can I help you stay on top of your tasks?"

DONE_MESSAGE = "Done. Let me know what else you need."


# ---------------------------------------------------------------------------
# Date helpers (deterministic, no external deps) — ported from mock-client.ts.
# ---------------------------------------------------------------------------


def _parse_relative_date(text: str) -> str | None:
    """Return an ISO-8601 date string for ``tomorrow``/``today``/``next week``.

    Mirrors ``parseRelativeDate`` in the TS mock.
    """
    now = datetime.now()
    if re.search(r"tomorrow", text):
        d = datetime(now.year, now.month, now.day)
        # add one day
        d = d.fromordinal(d.toordinal() + 1)
        m = re.search(r"(\d{1,2})\s*(am|pm)", text, re.IGNORECASE)
        if m:
            h = int(m.group(1) or 0)
            ap = (m.group(2) or "am").lower()
            if ap == "pm" and h != 12:
                h += 12
            if ap == "am" and h == 12:
                h = 0
            d = d.replace(hour=h, minute=0, second=0, microsecond=0)
        return d.isoformat()
    if re.search(r"today", text):
        d = datetime(now.year, now.month, now.day, 17, 0, 0, 0)
        return d.isoformat()
    if re.search(r"next week", text):
        d = datetime(now.year, now.month, now.day)
        d = d.fromordinal(d.toordinal() + 7)
        return d.isoformat()
    return None


def _priority_from_text(text: str) -> str:
    """Return a priority string inferred from keywords. Mirrors ``priorityFromText``."""
    if re.search(r"urgent", text):
        return "urgent"
    if re.search(r"high", text):
        return "high"
    if re.search(r"low", text):
        return "low"
    return "medium"


def _next_weekday(target_dow: int) -> str:
    """Return YYYY-MM-DD of the next occurrence of ``target_dow`` (0=Sun..6=Sat).

    Mirrors ``nextWeekday`` in the TS mock. The TS code converts both current
    and target day-of-week to a Mon=0..Sun=6 index (``(getDay()+6)%7``);
    Python's ``datetime.weekday()`` already uses Mon=0..Sun=6, so we only need
    to convert the JS-style ``target_dow`` (Sun=0..Sat=6) to the same index.
    """
    now = datetime.now()
    cur_mon0 = now.weekday()  # Mon=0..Sun=6
    target_mon0 = (target_dow + 6) % 7  # JS target_dow (Sun=0..Sat=6) -> Mon=0 index
    diff = target_mon0 - cur_mon0
    if diff <= 0:
        diff += 7
    d = datetime(now.year, now.month, now.day)
    d = d.fromordinal(d.toordinal() + diff)
    return d.date().isoformat()


def _next_week() -> str:
    """Return YYYY-MM-DD one week from today. Mirrors ``nextWeek``."""
    now = datetime.now()
    d = datetime(now.year, now.month, now.day)
    d = d.fromordinal(d.toordinal() + 7)
    return d.date().isoformat()


# ---------------------------------------------------------------------------
# MockLLM
# ---------------------------------------------------------------------------


class MockLLM(BaseChatModel):
    """Deterministic, offline chat model ported from ``MockLLMClient``.

    Inspects the last ``HumanMessage`` and emits canned tool calls on the first
    turn. On the second turn (when a ``ToolMessage`` is present) or when no
    intent matches, it emits a final prose response. Token counts are reported
    via ``response_metadata["usage"]`` mirroring the TS mock's
    ``Math.ceil(len/4)``.
    """

    model: str = Field(default=MODEL_NAME, description="Mock model identifier.")
    _call_count: int = 0

    @property
    def _llm_type(self) -> str:
        return "mock"

    # --- public invoke ----------------------------------------------------

    def _match_intent(self, text: str) -> list[dict[str, Any]]:
        """Return canned tool calls for ``text``. Mirrors ``matchIntent``."""
        self._call_count += 1
        calls: list[dict[str, Any]] = []
        call_idx = 0

        def _id() -> str:
            nonlocal call_idx
            i = call_idx
            call_idx += 1
            return f"call_{self._call_count}_{i}"

        # Create task: "create a task to ... tomorrow at 3 PM"
        create_match = re.search(
            r"create (?:a )?(?:task|todo)\b.*?(?:to |called |named |for )?(.+)",
            text,
        )
        if create_match and "delete" not in text:
            raw = create_match.group(1) or ""
            title = re.sub(r"^(to|for|called|named)\s+", "", raw, flags=re.IGNORECASE)
            title = re.sub(r"\.$", "", title).strip()
            due = _parse_relative_date(text)
            args: dict[str, Any] = {
                "title": title or "New task",
                "priority": _priority_from_text(text),
            }
            if due:
                args["dueDate"] = due
            calls.append({"id": _id(), "name": "create_task", "args": args})
            return calls

        # Delete every completed task
        if "delete" in text and "completed" in text:
            calls.append({"id": _id(), "name": "get_tasks", "args": {"status": "completed"}})
            return calls

        # Show only urgent work
        if re.search(r"(show|list|see).*(urgent|high priority)", text):
            calls.append({"id": _id(), "name": "filter_tasks", "args": {"priority": "urgent"}})
            return calls

        # Summarize this week
        if re.search(r"summar|what should i|this week", text):
            calls.append({"id": _id(), "name": "summarize_tasks", "args": {"scope": "this_week"}})
            return calls

        # Mark all finance-related as completed
        if re.search(r"mark.*completed", text) and re.search(r"finance|related", text):
            calls.append({"id": _id(), "name": "search_tasks", "args": {"query": "finance"}})
            return calls

        # Reschedule everything due today to Friday
        if re.search(r"reschedule|move.*to friday|move.*into next week", text):
            if "friday" in text:
                target = _next_weekday(5)
            elif "next week" in text:
                target = _next_week()
            else:
                target = _next_weekday(5)
            calls.append(
                {
                    "id": _id(),
                    "name": "schedule_tasks",
                    "args": {"scope": "due_today", "targetDate": target},
                }
            )
            return calls

        # Show today / what's due
        if re.search(r"today|what'?s due|upcoming", text):
            calls.append(
                {
                    "id": _id(),
                    "name": "get_tasks",
                    "args": {
                        "status": "active",
                        "sortField": "dueDate",
                        "sortDirection": "asc",
                    },
                }
            )
            return calls

        return calls

    def _final_response(self, text: str, had_tools: bool) -> str:
        """Return the final prose response. Mirrors ``finalResponse``."""
        if not had_tools:
            if text.strip() == "":
                return GREETING_MESSAGE
            return OUT_OF_SCOPE_MESSAGE
        return DONE_MESSAGE

    @staticmethod
    def _last_user_text(messages: list[BaseMessage]) -> str:
        for m in reversed(messages):
            if isinstance(m, HumanMessage):
                content = m.content
                if isinstance(content, str):
                    return content.lower()
                # content blocks — best effort
                return " ".join(
                    str(b.get("text", "")) for b in content if isinstance(b, dict)
                ).lower()
        return ""

    @staticmethod
    def _has_tool_results(messages: list[BaseMessage]) -> bool:
        return any(isinstance(m, ToolMessage) for m in messages)

    # --- BaseChatModel API -------------------------------------------------

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        text = self._last_user_text(messages)
        tool_calls = self._match_intent(text)
        had_tool_results = self._has_tool_results(messages)

        if had_tool_results or len(tool_calls) == 0:
            content = self._final_response(text, len(tool_calls) > 0)
            prompt_tokens = math.ceil(len(text) / 4)
            completion_tokens = math.ceil(len(content) / 4)
            total_tokens = math.ceil((len(text) + len(content)) / 4)
            msg = AIMessage(
                content=content,
                response_metadata={
                    "model": self.model,
                    "finish_reason": "stop",
                    "usage": {
                        "prompt_tokens": prompt_tokens,
                        "completion_tokens": completion_tokens,
                        "total_tokens": total_tokens,
                    },
                },
            )
        else:
            content = ""
            prompt_tokens = math.ceil(len(text) / 4)
            msg = AIMessage(
                content=content,
                tool_calls=tool_calls,
                response_metadata={
                    "model": self.model,
                    "finish_reason": "tool_calls",
                    "usage": {
                        "prompt_tokens": prompt_tokens,
                        "completion_tokens": 8,
                        "total_tokens": prompt_tokens + 8,
                    },
                },
            )
        gen = ChatGeneration(message=msg, generation_info=msg.response_metadata)
        return ChatResult(generations=[gen])

    # Convenience for direct / sync usage in tests and graph nodes.
    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(cast(list[BaseMessage], input))
            return cast(AIMessage, result.generations[0].message)
        # Fallback: let the base class handle other input shapes.
        return super().invoke(input, config=config, **kwargs)


# ---------------------------------------------------------------------------
# Builders
# ---------------------------------------------------------------------------


def build_mock_llm() -> MockLLM:
    """Return a fresh ``MockLLM`` instance for dev/tests."""
    return MockLLM()


def build_llm(s: Settings, model: str | None = None) -> ChatOpenAI:
    """Return a ``ChatOpenAI`` configured for OpenRouter using app settings.

    ``model`` overrides the configured default for this request only. The
    caller (``main._build_llm``) is responsible for validating ``model``
    against ``ALLOWED_MODELS`` before passing it here; an unvalidated value
    would still be sent to OpenRouter as-is.
    """
    return ChatOpenAI(
        model=model or s.openrouter_model,
        base_url=s.openrouter_base_url,
        api_key=SecretStr(s.openrouter_api_key),
        streaming=True,
    )
