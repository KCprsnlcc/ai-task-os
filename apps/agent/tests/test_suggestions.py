"""Tests for generate_suggestions — the follow-up chip generator.

Verifies valid JSON parsing, malformed-JSON handling, missing-field handling,
empty-items handling, and the exception path (returns None on any failure so
the stream never breaks).
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field
from typing_extensions import override

from agent.suggestions import generate_suggestions


class _ScriptedLLM(BaseChatModel):
    """Mock chat model that returns a canned string content for any invoke."""

    model: str = Field(default="mock/scripted")
    _canned: str = ""

    def set_response(self, text: str) -> None:
        self._canned = text

    @property
    def _llm_type(self) -> str:
        return "mock-scripted"

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        msg = AIMessage(content=self._canned)
        gen = ChatGeneration(message=msg)
        return ChatResult(generations=[gen])

    def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
        if isinstance(input, list) and all(isinstance(m, BaseMessage) for m in input):
            result = self._generate(list(input))
            return result.generations[0].message  # type: ignore[no-any-return]
        return super().invoke(input, config=config, **kwargs)  # type: ignore[no-any-return]


@pytest.mark.asyncio
async def test_generate_suggestions_parses_valid_single_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": ["high", "medium", "low"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "What priority?")
    assert result == {"mode": "single", "items": ["high", "medium", "low"]}


@pytest.mark.asyncio
async def test_generate_suggestions_parses_valid_multi_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "multi", "items": ["add due date", "set priority"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result == {"mode": "multi", "items": ["add due date", "set priority"]}


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_malformed_json() -> None:
    llm = _ScriptedLLM()
    llm.set_response("not json at all")
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_missing_fields() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single"}))  # no items
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_empty_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": []}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_invalid_mode() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "other", "items": ["a"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_returns_none_on_exception() -> None:
    class _BoomLLM(BaseChatModel):
        model: str = Field(default="mock/boom")

        @property
        def _llm_type(self) -> str:
            return "mock-boom"

        @override
        def _generate(self, *args: Any, **kwargs: Any) -> ChatResult:
            raise RuntimeError("boom")

        def invoke(self, input: Any, config: Any = None, **kwargs: Any) -> AIMessage:
            raise RuntimeError("boom")

    result = await generate_suggestions(_BoomLLM(), [HumanMessage(content="hi")], "Done.")
    assert result is None


@pytest.mark.asyncio
async def test_generate_suggestions_strips_trailing_punctuation_from_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(json.dumps({"mode": "single", "items": ["high.", "medium?", "low!"]}))
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "What priority?")
    assert result is not None
    assert result["items"] == ["high", "medium", "low"]


@pytest.mark.asyncio
async def test_generate_suggestions_truncates_to_four_items() -> None:
    llm = _ScriptedLLM()
    llm.set_response(
        json.dumps({"mode": "single", "items": ["a", "b", "c", "d", "e", "f"]})
    )
    result = await generate_suggestions(llm, [HumanMessage(content="hi")], "Done.")
    assert result is not None
    assert len(result["items"]) == 4
