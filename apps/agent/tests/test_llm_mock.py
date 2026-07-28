"""Tests for the MockLLM port and OpenRouter ChatOpenAI builder."""

from langchain_core.messages import HumanMessage, ToolMessage

from agent.llm import MockLLM, build_llm, build_mock_llm


def test_mock_llm_emits_create_task_tool_call() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="Create a task to finish my proposal tomorrow at 3 PM")])
    # Tool calls are on .tool_calls
    assert len(res.tool_calls) == 1
    assert res.tool_calls[0]["name"] == "create_task"
    assert "title" in res.tool_calls[0]["args"]


def test_mock_llm_final_response_after_tool_results() -> None:
    llm = MockLLM()
    res = llm.invoke(
        [
            HumanMessage(content="delete every completed task"),
            ToolMessage(content="[]", tool_call_id="x"),
        ]
    )
    assert len(res.tool_calls) == 0
    assert len(res.content) > 0


def test_mock_llm_out_of_scope_message() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="hello")])
    assert "tasks" in res.content.lower()


def test_mock_llm_create_task_includes_due_date_when_relative_date_present() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="Create a task to finish my proposal tomorrow at 3 PM")])
    assert res.tool_calls[0]["name"] == "create_task"
    args = res.tool_calls[0]["args"]
    assert "dueDate" in args
    assert args["priority"] == "medium"


def test_mock_llm_create_task_priority_urgent() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="Create a task to review the spec, urgent")])
    assert res.tool_calls[0]["name"] == "create_task"
    assert res.tool_calls[0]["args"]["priority"] == "urgent"


def test_mock_llm_delete_completed_emits_get_tasks() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="delete every completed task")])
    assert len(res.tool_calls) == 1
    assert res.tool_calls[0]["name"] == "get_tasks"
    assert res.tool_calls[0]["args"]["status"] == "completed"


def test_mock_llm_filter_urgent() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="show me only urgent work")])
    assert res.tool_calls[0]["name"] == "filter_tasks"
    assert res.tool_calls[0]["args"]["priority"] == "urgent"


def test_mock_llm_summarize() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="summarize this week")])
    assert res.tool_calls[0]["name"] == "summarize_tasks"
    assert res.tool_calls[0]["args"]["scope"] == "this_week"


def test_mock_llm_mark_finance_completed() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="mark all finance-related as completed")])
    assert res.tool_calls[0]["name"] == "search_tasks"
    assert res.tool_calls[0]["args"]["query"] == "finance"


def test_mock_llm_reschedule_to_friday() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="reschedule everything due today to Friday")])
    assert res.tool_calls[0]["name"] == "schedule_tasks"
    assert res.tool_calls[0]["args"]["scope"] == "due_today"
    assert "targetDate" in res.tool_calls[0]["args"]


def test_mock_llm_today_emits_get_tasks_active() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="what's due today")])
    assert res.tool_calls[0]["name"] == "get_tasks"
    assert res.tool_calls[0]["args"]["status"] == "active"


def test_mock_llm_final_response_done_after_tools() -> None:
    llm = MockLLM()
    res = llm.invoke(
        [
            HumanMessage(content="create a task to write docs"),
            ToolMessage(content="ok", tool_call_id="x"),
        ]
    )
    assert res.content == "Done. Let me know what else you need."


def test_mock_llm_empty_message_greeting() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="   ")])
    assert res.content == "How can I help you stay on top of your tasks?"


def test_mock_llm_out_of_scope_exact_message() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="hello")])
    assert res.content == (
        "I can only operate your tasks — create, organize, complete, delete, and summarize them. "
        'Try "Create a task to finish my proposal tomorrow at 3 PM" or '
        '"Delete every completed task".'
    )


def test_mock_llm_token_usage_mirrors_ts() -> None:
    llm = MockLLM()
    text = "create a task to write the report"
    res = llm.invoke([HumanMessage(content=text)])
    usage = res.response_metadata["usage"]
    prompt_tokens = (len(text) + 3) // 4  # ceil(len/4)
    assert usage["prompt_tokens"] == prompt_tokens
    assert usage["completion_tokens"] == 8


def test_mock_llm_final_token_usage() -> None:
    llm = MockLLM()
    text = "hello"
    res = llm.invoke([HumanMessage(content=text)])
    usage = res.response_metadata["usage"]
    content = res.content
    assert usage["prompt_tokens"] == -(-len(text) // 4)
    assert usage["completion_tokens"] == -(-len(content) // 4)
    assert usage["total_tokens"] == -(-(len(text) + len(content)) // 4)


def test_mock_llm_tool_call_ids_unique() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="create a task to write docs")])
    tc_id = res.tool_calls[0]["id"]
    assert tc_id.startswith("call_1_0")


def test_build_mock_llm_returns_mock() -> None:
    llm = build_mock_llm()
    assert isinstance(llm, MockLLM)


def test_build_llm_returns_chat_openai() -> None:
    from langchain_openai import ChatOpenAI

    from agent.config import Settings

    s = Settings(openrouter_api_key="test-key")
    llm = build_llm(s)
    assert isinstance(llm, ChatOpenAI)
    assert llm.model_name == s.openrouter_model
    assert llm.openai_api_base == s.openrouter_base_url
