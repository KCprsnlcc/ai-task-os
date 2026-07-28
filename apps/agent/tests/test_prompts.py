"""Tests for the PromptBuilder port (prompts.py)."""

from __future__ import annotations

from agent.prompts import build_system_prompt
from agent.tools import ALL_TOOL_SPECS


def test_system_prompt_contains_operating_rules() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    assert "You are the AI operator" in p
    assert "Operating rules" in p
    assert "create_task" in p
    assert "bulk_create" in p


def test_system_prompt_starts_with_operator_line() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    assert p.startswith("You are the AI operator of an AI-native task management application.")


def test_system_prompt_contains_all_nine_rules() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    for n in range(1, 10):
        assert f"{n}. " in p


def test_system_prompt_contains_available_tools_header() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    assert "## Available tools" in p


def test_system_prompt_catalogue_lists_every_tool() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    for spec in ALL_TOOL_SPECS:
        assert spec.name in p
        assert spec.description in p
        # catalogue format: "- <name> (<permission>): <description>"
        assert f"- {spec.name} ({spec.permission}):" in p


def test_system_prompt_does_not_refuse_generically() -> None:
    p = build_system_prompt(ALL_TOOL_SPECS)
    assert "I'm unable to assist" in p
    assert "I can't help with that" in p
    assert "I won't help with that" in p


def test_system_prompt_empty_tools() -> None:
    p = build_system_prompt([])
    assert "You are the AI operator" in p
    assert "## Available tools" in p


def test_system_prompt_is_stable_string() -> None:
    p1 = build_system_prompt(ALL_TOOL_SPECS)
    p2 = build_system_prompt(ALL_TOOL_SPECS)
    assert p1 == p2
