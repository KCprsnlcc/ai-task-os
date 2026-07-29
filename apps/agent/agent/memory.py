"""MemoryManager — assemble and maintain the memory layers feeding ContextBuilder.

Architecture
------------
Single concern: assemble and maintain the memory layers that feed the
ContextBuilder. Memory is split into short-term (this conversation) and
long-term (summarised) layers. When the estimated token cost of the
short-term layer exceeds the budget, older messages are folded into a
``long_context_summary``.

Layers tracked:
 - conversation messages (short-term)
 - long-context summary (long-term)
 - application memory (current filters, selected task, current screen)
 - execution history (recent tool calls + errors)
 - user preferences

The manager never calls the LLM itself; summarisation is delegated to an
injected ``Summariser`` so it stays testable with a deterministic mock.

Ported verbatim in behaviour from
``packages/shared/src/ai/memory/memory-manager.ts``. Constants
``CONTEXT_TOKEN_BUDGET`` (6000) and ``CHARS_PER_TOKEN`` (4) mirror
``packages/shared/src/constants.ts``.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass, field, replace
from typing import Any, Protocol

from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)

from agent.schemas.domain import Message, MessageRole, ToolCall, UserPreferences

# ---------------------------------------------------------------------------
# Constants — mirror packages/shared/src/constants.ts.
# ---------------------------------------------------------------------------

#: Soft token budget before the memory manager summarises older messages.
CONTEXT_TOKEN_BUDGET = 6000

#: Rough chars-per-token estimate for budget accounting without a tokenizer.
CHARS_PER_TOKEN = 4


# ---------------------------------------------------------------------------
# Public interfaces.
# ---------------------------------------------------------------------------


@dataclass
class ApplicationMemory:
    """Application memory mirroring the TS ``ApplicationMemory``.

    Field names are camelCase to match the TS wire format and the
    ContextBuilder rendering verbatim.
    """

    currentScreen: str = "today"
    currentFilters: dict[str, Any] = field(default_factory=dict)
    selectedTaskId: str | None = None


class Summariser(Protocol):
    """Interface mirroring the TS ``Summariser``."""

    async def summarise(self, messages: list[Message]) -> str: ...


@dataclass
class MemorySnapshot:
    """Snapshot of all memory layers, mirroring the TS ``MemorySnapshot``.

    ``messages`` are LangChain ``BaseMessage`` instances (the domain
    ``Message`` objects are converted by ``MemoryManager.snapshot``).
    """

    system: str
    long_context_summary: str | None
    messages: list[BaseMessage]
    application: ApplicationMemory
    recent_tool_calls: list[ToolCall]
    recent_errors: list[str]
    preferences: UserPreferences | None


# ---------------------------------------------------------------------------
# MemoryManager.
# ---------------------------------------------------------------------------


class MemoryManager:
    """Maintain the memory layers that feed the ContextBuilder.

    Ported from ``packages/shared/src/ai/memory/memory-manager.ts``.
    """

    def __init__(self, summariser: Summariser) -> None:
        self._summariser = summariser
        self._messages: list[Message] = []
        self._long_context_summary: str | None = None
        self._application: ApplicationMemory = ApplicationMemory()
        self._recent_tool_calls: list[ToolCall] = []
        self._recent_errors: list[str] = []
        self._preferences: UserPreferences | None = None

    # --- mutation hooks ---------------------------------------------------

    def load_history(self, messages: list[Message]) -> None:
        """Replace the short-term message list with a copy of ``messages``."""
        self._messages = [*messages]

    def append_message(self, msg: Message) -> None:
        """Append a single message to the short-term layer."""
        self._messages.append(msg)

    def set_application(self, **patch: Any) -> None:
        """Merge a partial patch into the application memory.

        Mirrors the TS ``setApplication(patch: Partial<ApplicationMemory>)``.
        Only ``currentScreen``, ``currentFilters`` and ``selectedTaskId`` are
        accepted; unknown keys are ignored to match the TS spread semantics.
        """
        allowed = {"currentScreen", "currentFilters", "selectedTaskId"}
        picked = {k: v for k, v in patch.items() if k in allowed}
        self._application = replace(self._application, **picked)

    def record_tool_call(self, call: ToolCall) -> None:
        """Record a tool call, capping recent calls at 20 and errors at 10.

        Mirrors the TS ``recordToolCall``: keeps the most recent 20 tool calls
        (``slice(-19)`` + new = 20) and, on failure, the most recent 10 errors
        (``slice(-9)`` + new = 10).
        """
        self._recent_tool_calls = [*self._recent_tool_calls[-19:], call]
        if call.status == "failed" and call.error:
            self._recent_errors = [*self._recent_errors[-9:], call.error]

    def set_preferences(self, prefs: UserPreferences) -> None:
        """Set the user preferences layer."""
        self._preferences = prefs

    # --- budget / compaction ---------------------------------------------

    def estimate_tokens(self) -> int:
        """Estimate the token cost of the current short-term message list.

        Mirrors ``estimateTokens``: ``ceil(total_content_length / CHARS_PER_TOKEN)``.
        """
        total = sum(len(m.content) for m in self._messages)
        return -(-total // CHARS_PER_TOKEN)  # ceil division

    async def compact_if_needed(self, budget_tokens: int | None = None) -> bool:
        """Fold older messages into the long-context summary if over budget.

        Returns ``True`` if compaction occurred. Keeps the most recent ~25% of
        messages and summarises the rest, mirroring ``compactIfNeeded``. The
        optional ``budget_tokens`` argument lets tests force compaction without
        monkeypatching; when ``None`` the module constant
        ``CONTEXT_TOKEN_BUDGET`` is used.
        """
        budget = CONTEXT_TOKEN_BUDGET if budget_tokens is None else budget_tokens
        if self.estimate_tokens() <= budget:
            return False
        # Keep the most recent ~25% of messages; summarise the rest.
        keep_from = max(1, len(self._messages) * 25 // 100)
        to_summarise = self._messages[:-keep_from]
        if not to_summarise:
            return False
        summary = await self._summariser.summarise(to_summarise)
        self._long_context_summary = (
            f"{self._long_context_summary}\n\n{summary}" if self._long_context_summary else summary
        )
        self._messages = self._messages[-keep_from:]
        return True

    # --- read -------------------------------------------------------------

    def snapshot(self, system_prompt: str) -> MemorySnapshot:
        """Return an immutable snapshot of all memory layers."""
        return MemorySnapshot(
            system=system_prompt,
            long_context_summary=self._long_context_summary,
            messages=[_to_llm_message(m) for m in self._messages],
            application=copy.deepcopy(self._application),
            recent_tool_calls=[*self._recent_tool_calls],
            recent_errors=[*self._recent_errors],
            preferences=self._preferences,
        )

    # --- lifecycle --------------------------------------------------------

    def reset(self) -> None:
        """Reset everything except preferences (used on conversation switch)."""
        self._messages = []
        self._long_context_summary = None
        self._recent_tool_calls = []
        self._recent_errors = []


# ---------------------------------------------------------------------------
# Helpers.
# ---------------------------------------------------------------------------


def _to_llm_message(m: Message) -> BaseMessage:
    """Convert a domain ``Message`` to a LangChain ``BaseMessage``.

    Mirrors the TS ``toLLMMessage`` (which only carries ``role`` and
    ``content``; tool calls are handled separately by the Dispatcher). The
    ``tool`` role maps to ``ToolMessage`` (tool_call_id left empty since the
    domain ``Message`` does not carry one).
    """
    if m.role == MessageRole.user:
        return HumanMessage(content=m.content)
    if m.role == MessageRole.assistant:
        return AIMessage(content=m.content)
    if m.role == MessageRole.tool:
        return ToolMessage(content=m.content, tool_call_id="")
    return SystemMessage(content=m.content)
