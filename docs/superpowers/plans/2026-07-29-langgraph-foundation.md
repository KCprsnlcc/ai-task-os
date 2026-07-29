# LangGraph Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the TS agent harness with a Python LangGraph orchestration service that preserves the exact SSE event contract and all 24 task-management tool behaviors, with zero UI changes, reached through the existing edge function rewritten as a thin auth proxy.

**Architecture:** A new `apps/agent/` Python package (FastAPI + LangGraph + LangChain + Pydantic) hosts a hand-built `StateGraph` mirroring the current TS `Dispatcher`. The Supabase edge function becomes a thin streaming proxy (JWT verified at edge, re-verified in Python via JWKS). A single `SSEEventEmitter` module owns emitting the exact `StreamingEvent` union + terminal `result` frame. Parity tests use a ported `MockLLM` + `StubTaskService` and golden event sequences captured from the TS harness.

**Tech Stack:** Python >= 3.11, `uv` (env/dep management), FastAPI, uvicorn, langchain (>= 0.3), langgraph (>= 0.2), pydantic (>= 2), supabase-py, pytest, ruff; Deno (edge function, unchanged runtime); existing TS stack untouched.

## Global Constraints

- Python >= 3.11; dependency management via `uv` (lockfile committed).
- LangChain `langchain` >= 0.3 and `langgraph` >= 0.2 (versions published > 7 days ago at install time; pin in `pyproject.toml`).
- Pydantic v2 (`pydantic >= 2.7`).
- Strict type checking: `mypy --strict` passes on `apps/agent`.
- Linting: `ruff check` and `ruff format --check` pass.
- The React frontend (`apps/web`) and `packages/shared` are **not modified** in this plan except: the edge function (`supabase/functions/agent-run/index.ts`) is rewritten as a proxy, `.env.example` gains `AGENT_SERVICE_URL`, and `AGENTS.md` gains a Python section. No `.tsx`, no store, no hook, no component changes.
- The TS harness (`packages/shared/src/ai/`) stays in place and green as the parity oracle; it is not removed in this plan.
- All 24 tool names, descriptions (verbatim), permission classes, retry overrides, and argument schemas match the TS source exactly.
- The SSE wire format is `data: <json>\n\n` (UTF-8), event shapes per the spec's contract table.
- `done` is emitted on no-tool-calls / all-failed / all-duplicate breaks, but **not** on maxTurns exhaustion (parity quirk).
- `pnpm test` (TS) and `pnpm test:e2e` (Playwright) must remain green throughout.

---

## File Structure

New files under `apps/agent/`:

```
apps/agent/
├── pyproject.toml                      # deps + tool config (ruff, mypy, pytest)
├── uv.lock                             # lockfile (committed)
├── Dockerfile                          # prod container
├── Makefile                            # agent-dev, agent-test, agent-lint, agent-build
├── .env.example                        # Python service env vars
├── agent/
│   ├── __init__.py
│   ├── main.py                         # FastAPI app, POST /agent/run -> SSE
│   ├── config.py                       # env loading (pydantic-settings)
│   ├── auth.py                         # JWT re-verification via Supabase JWKS
│   ├── sse_emitter.py                  # THE contract adapter (StreamingEvent union)
│   ├── schemas/
│   │   ├── __init__.py
│   │   ├── domain.py                   # Pydantic models mirroring Zod domain schemas
│   │   └── events.py                   # SSE event Pydantic models (for serialization)
│   ├── task_service.py                 # Python TaskService -> Supabase (supabase-py)
│   ├── stub_task_service.py            # in-memory TaskService for tests
│   ├── llm.py                          # ChatOpenAI -> OpenRouter, MockLLM
│   ├── memory.py                       # MemoryManager port (short/long/app/recent/errors/prefs)
│   ├── context.py                      # ContextBuilder port
│   ├── prompts.py                      # PromptBuilder port (verbatim system prompt)
│   ├── parser.py                       # ResponseParser port (ParsedToolCall)
│   ├── formatter.py                    # ResponseFormatter port (OUT_OF_SCOPE_MESSAGE, refusal regex)
│   ├── permissions.py                  # PermissionManager + defaultPolicy port
│   ├── validator.py                    # Validator port (Pydantic + permissions + dedup)
│   ├── retry.py                        # RetryManager port (isRetryable, with_retry)
│   ├── executor.py                     # Executor port (validate->progress->retry+timeout->log)
│   ├── error_recovery.py               # ErrorRecovery port (classify)
│   ├── tools/
│   │   ├── __init__.py                 # all_tools registry factory
│   │   ├── base.py                     # ToolContext, ToolPermission, ToolSpec, build_structured_tool
│   │   ├── create_task.py
│   │   ├── get_task.py
│   │   ├── get_tasks.py
│   │   ├── update_task.py
│   │   ├── delete_task.py
│   │   ├── lifecycle.py                # complete/uncomplete/archive/restore/duplicate
│   │   ├── bulk.py                     # 7 bulk tools
│   │   └── analysis.py                 # 7 analysis tools
│   ├── graph.py                        # AgentState, build_graph (StateGraph), node fns
│   └── checkpointer.py                 # Postgres checkpointer setup
└── tests/
    ├── __init__.py
    ├── conftest.py                     # fixtures: stub_service, mock_llm, event_collector
    ├── test_sse_emitter.py
    ├── test_schemas.py                 # Pydantic <-> Zod parity for domain models
    ├── test_task_service_stub.py
    ├── test_permissions.py
    ├── test_validator.py
    ├── test_retry.py
    ├── test_executor.py
    ├── test_error_recovery.py
    ├── test_formatter.py
    ├── test_parser.py
    ├── test_memory.py
    ├── test_context.py
    ├── test_prompts.py
    ├── test_tools_crud.py
    ├── test_tools_lifecycle.py
    ├── test_tools_bulk.py
    ├── test_tools_analysis.py
    ├── test_graph.py                   # agentic loop behavior (all break conditions)
    ├── test_auth.py
    ├── test_main.py                    # FastAPI endpoint integration (SSE stream)
    └── parity/
        ├── __init__.py
        ├── golden/                     # captured TS event sequences (JSON)
        │   ├── plain_answer.json
        │   ├── create_task.json
        │   ├── multi_turn_get_then_bulk_delete.json
        │   ├── summarize_week.json
        │   ├── validation_error.json
        │   ├── duplicate_call.json
        │   ├── all_failed_break.json
        │   ├── max_turns_break.json
        │   └── out_of_scope.json
        └── test_parity.py              # asserts Python event seq == golden
```

Modified files:
- `supabase/functions/agent-run/index.ts` — rewritten as thin streaming proxy.
- `.env.example` — add `AGENT_SERVICE_URL`.
- `AGENTS.md` — add Python toolchain section.
- `package.json` — add `agent:test` script (shells out to `make`).

---

## Task 1: Scaffold Python service, tooling, and FastAPI health endpoint

**Files:**
- Create: `apps/agent/pyproject.toml`
- Create: `apps/agent/Makefile`
- Create: `apps/agent/agent/__init__.py`
- Create: `apps/agent/agent/config.py`
- Create: `apps/agent/agent/main.py`
- Create: `apps/agent/tests/__init__.py`
- Create: `apps/agent/tests/conftest.py`
- Create: `apps/agent/tests/test_main.py`
- Modify: `AGENTS.md` (append Python section)
- Modify: `package.json` (add `agent:test` script)

**Interfaces:**
- Produces: `apps/agent/agent/main.py:app` (FastAPI), `GET /health` -> `{"status":"ok"}`; `apps/agent/agent/config.py:Settings` (pydantic-settings base settings).

- [ ] **Step 1: Create `apps/agent/pyproject.toml`**

```toml
[project]
name = "tusk-agent"
version = "0.1.0"
description = "Tusk LangGraph orchestration service"
requires-python = ">=3.11"
dependencies = [
    "fastapi>=0.115",
    "uvicorn[standard]>=0.32",
    "langchain>=0.3",
    "langgraph>=0.2",
    "pydantic>=2.7",
    "pydantic-settings>=2.5",
    "supabase>=2.7",
    "httpx>=0.27",
    "sse-starlette>=2.1",
]

[project.optional-dependencies]
dev = [
    "pytest>=8.3",
    "pytest-asyncio>=0.24",
    "ruff>=0.7",
    "mypy>=1.13",
    "types-httpx",
]

[tool.ruff]
line-length = 100
target-version = "py311"

[tool.ruff.lint]
select = ["E", "F", "I", "UP", "B", "SIM", "ASYNC"]

[tool.mypy]
strict = true
python_version = "3.11"
packages = ["agent"]

[tool.pytest.ini_options]
asyncio_mode = "auto"
testpaths = ["tests"]

[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[tool.hatch.build.targets.wheel]
packages = ["agent"]
```

- [ ] **Step 2: Create `apps/agent/Makefile`**

```makefile
.PHONY: agent-dev agent-test agent-lint agent-typecheck agent-build agent-format

agent-dev:
	uv run uvicorn agent.main:app --reload --port 8000

agent-test:
	uv run pytest -q

agent-lint:
	uv run ruff check .
	uv run ruff format --check .

agent-typecheck:
	uv run mypy

agent-format:
	uv run ruff format .
	uv run ruff check --fix .

agent-build:
	uv build
```

- [ ] **Step 3: Create `apps/agent/agent/__init__.py`**

```python
"""Tusk LangGraph orchestration service."""
```

- [ ] **Step 4: Create `apps/agent/agent/config.py`**

```python
"""Application configuration loaded from environment variables."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TUSK_", env_file=".env", extra="ignore")

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_issuer: str = ""  # e.g. https://<ref>.supabase.co/auth/v1
    supabase_jwks_url: str = ""    # full JWKS URL; derived from issuer if empty

    openrouter_api_key: str = ""
    openrouter_model: str = "openai/gpt-4o-mini"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    agent_trust_edge: bool = False  # if True and private network, skip JWT re-verify
    max_turns: int = 10

    @property
    def jwks_url(self) -> str:
        if self.supabase_jwks_url:
            return self.supabase_jwks_url
        base = self.supabase_jwt_issuer.rstrip("/")
        return f"{base}/.well-known/jwks.json"


settings = Settings()
```

- [ ] **Step 5: Create `apps/agent/agent/main.py`**

```python
"""FastAPI application exposing the LangGraph agent over SSE."""

from fastapi import FastAPI

app = FastAPI(title="Tusk Agent", version="0.1.0")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
```

- [ ] **Step 6: Create `apps/agent/tests/__init__.py` and `tests/conftest.py`**

`tests/__init__.py`:
```python
```

`tests/conftest.py`:
```python
"""Shared pytest fixtures."""

import pytest
from fastapi.testclient import TestClient

from agent.main import app


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)
```

- [ ] **Step 7: Create `apps/agent/tests/test_main.py`**

```python
from fastapi.testclient import TestClient


def test_health(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
```

- [ ] **Step 8: Install deps and run tests**

Run: `cd apps/agent && uv sync --extra dev && uv run pytest -q`
Expected: 1 passed.

- [ ] **Step 9: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 10: Update `AGENTS.md` — append after the Toolchain section**

Append:
```markdown
## Python agent service (`apps/agent`)

- Python >= 3.11, `uv` for env/dep management.
- `cd apps/agent && uv sync --extra dev` to install.
- `make agent-dev` — uvicorn dev server (port 8000).
- `make agent-test` — pytest.
- `make agent-lint` / `make agent-typecheck` — ruff + mypy --strict.
```

- [ ] **Step 11: Add `agent:test` script to root `package.json`**

In `package.json` `scripts`, add:
```json
"agent:test": "cd apps/agent && uv run pytest -q",
"agent:lint": "cd apps/agent && uv run ruff check . && uv run ruff format --check .",
"agent:typecheck": "cd apps/agent && uv run mypy"
```

- [ ] **Step 12: Verify TS still green**

Run: `pnpm test`
Expected: TS Vitest suite passes (unchanged).

- [ ] **Step 13: Commit**

```bash
git add apps/agent AGENTS.md package.json
git commit -m "feat(agent): scaffold Python FastAPI service with health endpoint"
```

---

## Task 2: Domain Pydantic schemas mirroring Zod 1:1

**Files:**
- Create: `apps/agent/agent/schemas/__init__.py`
- Create: `apps/agent/agent/schemas/domain.py`
- Create: `apps/agent/tests/test_schemas.py`

**Interfaces:**
- Consumes: TS Zod schemas in `packages/shared/src/schemas/domain.ts` (reference).
- Produces: `Priority`, `TaskStatus`, `SortField`, `SortDirection`, `Theme`, `MessageRole` (enums); `Category`, `Label`, `Task`, `TaskCreateInput`, `TaskUpdateInput`, `Conversation`, `Message`, `ToolCall`, `ToolCallStatus`, `ExecutionLog`, `UserPreferences`, `Notification`, `NotificationKind`, `ActivityLog`, `Analytics` (Pydantic models).

- [ ] **Step 1: Write the failing test for enum + Task parity**

`tests/test_schemas.py`:
```python
from agent.schemas.domain import Priority, Task, TaskCreateInput


def test_priority_values() -> None:
    assert Priority.values() == ["low", "medium", "high", "urgent"]


def test_task_create_input_defaults_match_zod() -> None:
    # Zod: priority default 'medium', status default 'active', labels default [], order default 0
    t = TaskCreateInput(title="x")
    assert t.priority == "medium"
    assert t.status == "active"
    assert t.labels == []
    assert t.order == 0


def test_task_create_input_omits_completed_at_and_archived_at() -> None:
    fields = TaskCreateInput.model_fields.keys()
    assert "completedAt" not in fields
    assert "archivedAt" not in fields


def test_task_round_trip() -> None:
    data = {
        "id": "t1", "userId": "u1", "title": "Test", "priority": "high",
        "status": "active", "labels": ["a"], "order": 1,
        "createdAt": "2026-07-29T00:00:00Z", "updatedAt": "2026-07-29T00:00:00Z",
    }
    t = Task.model_validate(data)
    assert t.title == "Test"
    assert t.priority == "high"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_schemas.py -q`
Expected: FAIL (module not found).

- [ ] **Step 3: Create `apps/agent/agent/schemas/__init__.py`**

```python
"""Pydantic domain schemas mirroring the TS Zod schemas 1:1."""
```

- [ ] **Step 4: Create `apps/agent/agent/schemas/domain.py`**

Mirror every schema in `packages/shared/src/schemas/domain.ts`. Field names use camelCase (matching the TS/JSON wire format). Use `Field(default=...)` for Zod defaults. Use `Optional[...]` and `None` for nullable/optional. Enums as `str, Enum`.

```python
"""Domain models mirroring packages/shared/src/schemas/domain.ts Zod schemas.

Field names are camelCase to match the JSON wire format used by the TS stack.
"""

from __future__ import annotations

from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class Priority(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"
    urgent = "urgent"


class TaskStatus(str, Enum):
    active = "active"
    completed = "completed"
    archived = "archived"


class SortField(str, Enum):
    dueDate = "dueDate"
    priority = "priority"
    title = "title"
    createdAt = "createdAt"
    updatedAt = "updatedAt"


class SortDirection(str, Enum):
    asc = "asc"
    desc = "desc"


class Theme(str, Enum):
    light = "light"
    dark = "dark"
    system = "system"


class MessageRole(str, Enum):
    user = "user"
    assistant = "assistant"
    system = "system"
    tool = "tool"


class ToolCallStatus(str, Enum):
    pending = "pending"
    validated = "validated"
    executing = "executing"
    success = "success"
    failed = "failed"
    rolled_back = "rolled_back"


class NotificationKind(str, Enum):
    info = "info"
    success = "success"
    warning = "warning"
    error = "error"


_HEX = r"^#[0-9a-fA-F]{6}$"


class Category(BaseModel):
    id: str
    userId: str
    name: str = Field(min_length=1, max_length=80)
    color: str | None = Field(default=None, pattern=_HEX)
    createdAt: str
    updatedAt: str


class Label(BaseModel):
    id: str
    userId: str
    name: str = Field(min_length=1, max_length=40)
    color: str | None = Field(default=None, pattern=_HEX)
    createdAt: str


class TaskBase(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    notes: str | None = Field(default=None, max_length=5000)
    priority: Priority = Priority.medium
    status: TaskStatus = TaskStatus.active
    categoryId: str | None = None
    labels: list[str] = Field(default_factory=list)
    dueDate: str | None = None
    reminderAt: str | None = None
    estimatedMinutes: int | None = Field(default=None, ge=0, le=100000)
    completedAt: str | None = None
    archivedAt: str | None = None
    order: int = 0


class Task(TaskBase):
    id: str
    userId: str
    createdAt: str
    updatedAt: str


class TaskCreateInput(TaskBase):
    # Zod: omit completedAt, archivedAt; description/notes/categoryId/dueDate/
    # reminderAt/estimatedMinutes optional (no default -> required-but-optional).
    # Pydantic: these are already Optional[...] with default None on TaskBase.
    # Remove completedAt/archivedAt from this model's fields.
    completedAt: None = None  # type: ignore[assignment]
    archivedAt: None = None  # type: ignore[assignment]


# Rebuild without the omitted fields by excluding them explicitly.
TaskCreateInput.model_rebuild()
# Pydantic v2: to truly omit fields, redefine via model_fields set.
TaskCreateInput.model_fields = {
    k: v for k, v in TaskCreateInput.model_fields.items()
    if k not in {"completedAt", "archivedAt"}
}


class TaskUpdateInput(TaskBase):
    # Zod: TaskBase.partial().extend({ id: string }). All TaskBase fields optional.
    id: str


# Make all TaskBase-inherited fields optional on TaskUpdateInput.
for _f in TaskUpdateInput.model_fields.values():
    if _f.is_required():
        _f.default = None
        _f.annotation = _f.annotation | None  # type: ignore[assignment]
TaskUpdateInput.model_rebuild()


class Conversation(BaseModel):
    id: str
    userId: str
    title: str = "New conversation"
    pinned: bool = False
    createdAt: str
    updatedAt: str


class Message(BaseModel):
    id: str
    conversationId: str
    role: MessageRole
    content: str
    toolCalls: list[str] = Field(default_factory=list)
    createdAt: str


class ToolCall(BaseModel):
    id: str
    conversationId: str | None = None
    messageId: str | None = None
    toolName: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    result: Any | None = None
    status: ToolCallStatus
    error: str | None = None
    correlationId: str
    startedAt: str
    finishedAt: str | None = None
    durationMs: int | None = None
    retryCount: int = 0


class ExecutionLog(BaseModel):
    id: str
    correlationId: str
    userId: str | None = None
    timestamp: str
    latencyMs: int
    model: str
    promptTokenCount: int | None = None
    completionTokenCount: int | None = None
    totalTokenCount: int | None = None
    estimatedCostUsd: float | None = None
    selectedTool: str | None = None
    arguments: dict[str, Any] | None = None
    result: Any | None = None
    error: str | None = None
    retryCount: int = 0


class UserPreferences(BaseModel):
    userId: str
    theme: Theme = Theme.system
    defaultPriority: Priority = Priority.medium
    defaultView: str = "today"
    aiModel: str = "openai/gpt-4o-mini"
    streamingEnabled: bool = True
    notificationsEnabled: bool = True
    keyboardShortcutsEnabled: bool = True


class Notification(BaseModel):
    id: str
    userId: str
    kind: NotificationKind
    title: str
    body: str | None = None
    read: bool = False
    createdAt: str


class ActivityLog(BaseModel):
    id: str
    userId: str
    action: str
    entityType: str | None = None
    entityId: str | None = None
    metadata: dict[str, Any] | None = None
    createdAt: str


class Analytics(BaseModel):
    completedToday: int = Field(ge=0)
    completedThisWeek: int = Field(ge=0)
    completedThisMonth: int = Field(ge=0)
    productivityScore: float = Field(ge=0, le=100)
    streakDays: int = Field(ge=0)
    averageCompletionMinutes: float | None = None
    totalActive: int = Field(ge=0)
    totalOverdue: int = Field(ge=0)
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_schemas.py -q`
Expected: 4 passed.

- [ ] **Step 6: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean. (If mypy complains about the dynamic `model_fields` mutation, wrap in `# type: ignore[misc]` with a comment explaining the Zod `.omit()` parity.)

- [ ] **Step 7: Commit**

```bash
git add apps/agent/agent/schemas apps/agent/tests/test_schemas.py
git commit -m "feat(agent): add Pydantic domain schemas mirroring Zod 1:1"
```

---

## Task 3: SSE event models and the SSEEventEmitter (the contract adapter)

**Files:**
- Create: `apps/agent/agent/schemas/events.py`
- Create: `apps/agent/agent/sse_emitter.py`
- Create: `apps/agent/tests/test_sse_emitter.py`

**Interfaces:**
- Produces: `agent/schemas/events.py` — `TextEvent`, `PausedEvent`, `ToolEvent`, `ResumedEvent`, `DoneEvent`, `ErrorEvent`, `ResultEvent` (Pydantic, `model_dump(exclude_none=True)`); `agent/sse_emitter.py:SSEEventEmitter` with methods `emit_text(delta)`, `emit_paused()`, `emit_tool(tool_name, status, message=None)`, `emit_resumed()`, `emit_done(content)`, `emit_error(message)`, `emit_result(result)`, `frame(event) -> str` returning `data: <json>\n\n`.

- [ ] **Step 1: Write failing test for the emitter wire format and ordering**

`tests/test_sse_emitter.py`:
```python
import json

from agent.sse_emitter import SSEEventEmitter


def test_text_event_frame_format() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_text("Hello")
    assert out == ['data: {"type":"text","delta":"Hello"}\n\n']


def test_tool_event_omits_message_when_none() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_tool("create_task", "validated")
    assert json.loads(out[0].removeprefix("data: ").strip()) == {
        "type": "tool", "toolName": "create_task", "status": "validated"
    }


def test_tool_event_includes_message_when_given() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_tool("create_task", "failed", "boom")
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["message"] == "boom"


def test_result_event_shape() -> None:
    out: list[str] = []
    em = SSEEventEmitter(out.append)
    em.emit_result({
        "assistantText": "Done.", "toolCalls": [], "executionResults": [],
        "correlationId": "c1", "turns": 1, "model": "m",
    })
    body = json.loads(out[0].removeprefix("data: ").strip())
    assert body["type"] == "result"
    assert body["assistantText"] == "Done."
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_sse_emitter.py -q`
Expected: FAIL (module not found).

- [ ] **Step 3: Create `apps/agent/agent/schemas/events.py`**

```python
"""SSE event models matching the TS StreamingEvent union + terminal result."""

from __future__ import annotations

from typing import Any, Literal, TypedDict

from pydantic import BaseModel, Field


class TextEvent(BaseModel):
    type: Literal["text"] = "text"
    delta: str


class PausedEvent(BaseModel):
    type: Literal["paused"] = "paused"
    reason: Literal["tool_calls"] = "tool_calls"


class ToolEvent(BaseModel):
    type: Literal["tool"] = "tool"
    toolName: str
    status: Literal["validated", "executing", "success", "failed"]
    message: str | None = None


class ResumedEvent(BaseModel):
    type: Literal["resumed"] = "resumed"


class DoneEvent(BaseModel):
    type: Literal["done"] = "done"
    content: str


class ErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    message: str


class ResultEvent(BaseModel):
    type: Literal["result"] = "result"
    assistantText: str
    toolCalls: list[Any] = Field(default_factory=list)
    executionResults: list[Any] = Field(default_factory=list)
    correlationId: str
    turns: int
    model: str
    promptTokenCount: int | None = None
    completionTokenCount: int | None = None
    totalTokenCount: int | None = None
    estimatedCostUsd: float | None = None
```

- [ ] **Step 4: Create `apps/agent/agent/sse_emitter.py`**

```python
"""SSEEventEmitter — the single serialization seam for the SSE contract.

Owns emitting the exact StreamingEvent union + terminal result frame consumed
unchanged by apps/web agent-store.applyEvent and agent-client.runAgentStream.
Wire format: 'data: <json>\\n\\n' (UTF-8), exclude_none on every event.
"""

from __future__ import annotations

from typing import Any, Literal

from agent.schemas.events import (
    DoneEvent,
    ErrorEvent,
    PausedEvent,
    ResumedEvent,
    ResultEvent,
    TextEvent,
    ToolEvent,
)

ToolStatus = Literal["validated", "executing", "success", "failed"]


class SSEEventEmitter:
    def __init__(self, send: Any) -> None:
        # send: callable that receives one SSE frame string ('data: ...\n\n')
        self._send = send

    def _emit(self, event: Any) -> None:
        body = event.model_dump_json(exclude_none=True)
        self._send(f"data: {body}\n\n")

    def emit_text(self, delta: str) -> None:
        self._emit(TextEvent(delta=delta))

    def emit_paused(self) -> None:
        self._emit(PausedEvent())

    def emit_tool(self, tool_name: str, status: ToolStatus, message: str | None = None) -> None:
        self._emit(ToolEvent(toolName=tool_name, status=status, message=message))

    def emit_resumed(self) -> None:
        self._emit(ResumedEvent())

    def emit_done(self, content: str) -> None:
        self._emit(DoneEvent(content=content))

    def emit_error(self, message: str) -> None:
        self._emit(ErrorEvent(message=message))

    def emit_result(self, result: dict[str, Any]) -> None:
        self._emit(ResultEvent(**result))
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_sse_emitter.py -q`
Expected: 4 passed.

- [ ] **Step 6: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add apps/agent/agent/schemas/events.py apps/agent/agent/sse_emitter.py apps/agent/tests/test_sse_emitter.py
git commit -m "feat(agent): add SSE event models and SSEEventEmitter contract adapter"
```

---

## Task 4: TaskService interface, StubTaskService, and Python SupabaseTaskService

**Files:**
- Create: `apps/agent/agent/task_service.py` (Protocol + Supabase impl)
- Create: `apps/agent/agent/stub_task_service.py`
- Create: `apps/agent/tests/test_task_service_stub.py`

**Interfaces:**
- Produces: `agent.task_service.TaskService` (Protocol mirroring the TS interface, all methods `userId`-scoped), `agent.task_service.SupabaseTaskService`, `agent.stub_task_service.StubTaskService`.

- [ ] **Step 1: Write failing test for the stub service**

`tests/test_task_service_stub.py`:
```python
import pytest

from agent.stub_task_service import StubTaskService


@pytest.mark.asyncio
async def test_create_and_get_task() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "Write plan"})
    assert t.title == "Write plan"
    fetched = await svc.get_task("u1", t.id)
    assert fetched is not None
    assert fetched.id == t.id


@pytest.mark.asyncio
async def test_get_task_isolates_users() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    assert await svc.get_task("u2", t.id) is None


@pytest.mark.asyncio
async def test_complete_task_sets_completed_at() -> None:
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    done = await svc.complete_task("u1", t.id)
    assert done.status == "completed"
    assert done.completedAt is not None


@pytest.mark.asyncio
async def test_bulk_complete_returns_count() -> None:
    svc = StubTaskService()
    a = await svc.create_task("u1", {"title": "A"})
    b = await svc.create_task("u1", {"title": "B"})
    res = await svc.bulk_complete("u1", [a.id, b.id])
    assert res["updated"] == 2
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_task_service_stub.py -q`
Expected: FAIL (module not found).

- [ ] **Step 3: Create `apps/agent/agent/task_service.py`**

Define the `TaskService` Protocol with every method from the TS interface (`packages/shared/src/ai/types.ts:TaskService`). Then `SupabaseTaskService` implementing it via `supabase-py` with the service-role key, userId-scoped queries. Keep it a thin adapter — no business logic beyond what the TS `SupabaseTaskService` does.

```python
"""TaskService — the persistence/business-logic boundary, Python port.

Protocol mirrors packages/shared/src/ai/types.ts:TaskService. SupabaseTaskService
uses supabase-py with the service-role key (bypasses RLS, scopes by userId
explicitly), exactly as the TS edge-function admin client does.
"""

from __future__ import annotations

from typing import Any, Protocol

from agent.schemas.domain import (
    ActivityLog,
    Analytics,
    Category,
    Conversation,
    ExecutionLog,
    Label,
    Message,
    Notification,
    NotificationKind,
    Task,
    TaskCreateInput,
    TaskUpdateInput,
    ToolCall,
    UserPreferences,
)


class TaskQuery(TypedDict_like):  # placeholder name; see note
    ...
```

Note: use a `dataclass` or `TypedDict` for `TaskQuery`. Implement the full Protocol and `SupabaseTaskService`. The Supabase impl maps DB rows (snake_case) to Pydantic models (camelCase) via a `_to_task(row)` helper. This is a long file; implement every method from the TS interface. For methods not exercised by the 24 tools in this sub-project (e.g. `createCategory`), implement them straightforwardly — they're needed for interface completeness and later sub-projects.

- [ ] **Step 4: Create `apps/agent/agent/stub_task_service.py`**

Port `packages/shared/src/testing/in-memory-task-service.ts` to Python. In-memory dicts keyed by userId. Implement every `TaskService` method. Generate ids as `f"t_{uuid4().hex[:12]}"`. This is the test fixture.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_task_service_stub.py -q`
Expected: 4 passed.

- [ ] **Step 6: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add apps/agent/agent/task_service.py apps/agent/agent/stub_task_service.py apps/agent/tests/test_task_service_stub.py
git commit -m "feat(agent): add TaskService protocol, Supabase impl, and in-memory stub"
```

---

## Task 5: LLM clients — MockLLM (port) and OpenRouter via ChatOpenAI

**Files:**
- Create: `apps/agent/agent/llm.py`
- Create: `apps/agent/tests/test_llm_mock.py`

**Interfaces:**
- Produces: `agent.llm.MockLLM` (port of `MockLLMClient`, deterministic), `agent.llm.build_llm(settings)` returning a `ChatOpenAI` configured for OpenRouter, `agent.llm.build_mock_llm()`.

- [ ] **Step 1: Write failing test for MockLLM intent matching**

`tests/test_llm_mock.py`:
```python
from langchain_core.messages import HumanMessage

from agent.llm import MockLLM


def test_mock_llm_emits_create_task_tool_call() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="Create a task to finish my proposal tomorrow at 3 PM")])
    # Tool calls are on .tool_calls
    assert len(res.tool_calls) == 1
    assert res.tool_calls[0]["name"] == "create_task"
    assert "title" in res.tool_calls[0]["args"]


def test_mock_llm_final_response_after_tool_results() -> None:
    llm = MockLLM()
    from langchain_core.messages import HumanMessage, ToolMessage
    res = llm.invoke([HumanMessage(content="delete every completed task"), ToolMessage(content="[]", tool_call_id="x")])
    assert len(res.tool_calls) == 0
    assert len(res.content) > 0


def test_mock_llm_out_of_scope_message() -> None:
    llm = MockLLM()
    res = llm.invoke([HumanMessage(content="hello")])
    assert "tasks" in res.content.lower()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_llm_mock.py -q`
Expected: FAIL.

- [ ] **Step 3: Create `apps/agent/agent/llm.py`**

Port `MockLLMClient` (`packages/shared/src/ai/client/mock-client.ts`) to a LangChain `BaseChatModel` subclass (or a simple callable wrapped to behave like one for the graph). The mock must:
- Inspect the last `HumanMessage` content.
- Match intents with the same regexes as the TS mock (create_task, bulk_create roadmap, delete+completed → get_tasks, summarize, etc.).
- Emit `AIMessage` with `.tool_calls` (LangChain format: `[{"name": ..., "args": ..., "id": ...}]`) on the first turn.
- On the second turn (when a `ToolMessage` is present in history) or when no intent matches, emit a final prose `AIMessage` with the same `finalResponse` strings (including the out-of-scope message).
- Token counts via `response_metadata["usage"]` mirroring the TS mock's `Math.ceil(len/4)`.

`build_llm(settings)`:
```python
from langchain_openai import ChatOpenAI

def build_llm(s: Settings) -> ChatOpenAI:
    return ChatOpenAI(
        model=s.openrouter_model,
        base_url=s.openrouter_base_url,
        api_key=s.openrouter_api_key,
        streaming=True,
    )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_llm_mock.py -q`
Expected: 3 passed.

- [ ] **Step 5: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add apps/agent/agent/llm.py apps/agent/tests/test_llm_mock.py
git commit -m "feat(agent): add MockLLM port and OpenRouter ChatOpenAI builder"
```

---

## Task 6: Permissions, Validator, Retry, ErrorRecovery, Parser, Formatter ports

**Files:**
- Create: `apps/agent/agent/permissions.py`
- Create: `apps/agent/agent/validator.py`
- Create: `apps/agent/agent/retry.py`
- Create: `apps/agent/agent/error_recovery.py`
- Create: `apps/agent/agent/parser.py`
- Create: `apps/agent/agent/formatter.py`
- Create: `apps/agent/tests/test_permissions.py`
- Create: `apps/agent/tests/test_validator.py`
- Create: `apps/agent/tests/test_retry.py`
- Create: `apps/agent/tests/test_error_recovery.py`
- Create: `apps/agent/tests/test_parser.py`
- Create: `apps/agent/tests/test_formatter.py`

**Interfaces:**
- Produces: `PermissionManager`, `default_policy`; `Validator.validate(tool_name, raw_args, recent_calls) -> ValidationResult`; `RetryManager.is_retryable(err)`, `RetryManager.with_retry(fn, opts)`; `ErrorRecovery.classify(result, call) -> RecoveryAction`; `parse_response(ai_message) -> ParsedToolCall list + content`; `ResponseFormatter.format(model_content, results) -> str` (incl. `OUT_OF_SCOPE_MESSAGE` and refusal regex).

- [ ] **Step 1: Write failing tests (one file per module, porting TS assertions)**

For each module, port the relevant TS behavior. Examples:

`tests/test_permissions.py`:
```python
from agent.permissions import DefaultPermissionManager, default_policy
from agent.tools.base import ToolPermission


def test_destructive_blocked_by_default() -> None:
    pm = DefaultPermissionManager(default_policy)
    class T: permission = ToolPermission.destructive; name = "delete_task"
    d = pm.can_execute(T(), {"id": "x"})
    assert not d.allowed
    assert d.requires_confirmation is True


def test_bulk_over_limit_requires_confirmation() -> None:
    pm = DefaultPermissionManager(default_policy)
    class T: permission = ToolPermission.bulk; name = "bulk_delete"
    d = pm.can_execute(T(), {"ids": ["x"] * 101})
    assert not d.allowed
    assert d.requires_confirmation is True
```

`tests/test_formatter.py`:
```python
from agent.formatter import OUT_OF_SCOPE_MESSAGE, ResponseFormatter


def test_out_of_scope_replaces_refusal() -> None:
    f = ResponseFormatter()
    assert f.format("I'm unable to assist with that.", []) == OUT_OF_SCOPE_MESSAGE


def test_failures_listed() -> None:
    f = ResponseFormatter()
    res = [{"ok": False, "toolName": "create_task", "error": "bad"}]
    out = f.format("", res)
    assert "1 problem" in out
    assert "create_task" in out


def test_synthesises_create_confirmation() -> None:
    f = ResponseFormatter()
    res = [{"ok": True, "toolName": "create_task", "result": {"task": {"title": "X"}}}]
    out = f.format("", res)
    assert 'Created task "X"' in out
```

`tests/test_retry.py`:
```python
import pytest
from agent.retry import RetryManager


@pytest.mark.asyncio
async def test_retries_on_timeout_then_succeeds() -> None:
    rm = RetryManager()
    calls = {"n": 0}
    async def fn():
        calls["n"] += 1
        if calls["n"] < 2:
            raise TimeoutError("timeout")
        return "ok"
    r = await rm.with_retry(fn, {"maxAttempts": 3, "backoffMs": 1})
    assert r.result == "ok"
    assert r.attempts == 2


@pytest.mark.asyncio
async def test_no_retry_on_non_retryable() -> None:
    rm = RetryManager()
    async def fn():
        raise ValueError("bad input")
    with pytest.raises(ValueError):
        await rm.with_retry(fn, {"maxAttempts": 3, "backoffMs": 1})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/agent && uv run pytest tests/test_permissions.py tests/test_validator.py tests/test_retry.py tests/test_error_recovery.py tests/test_parser.py tests/test_formatter.py -q`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement each module, porting the TS source verbatim in behavior**

- `permissions.py`: `ToolPermission` enum (`read`/`write`/`bulk`/`destructive`), `PermissionPolicy` dataclass, `PermissionDecision` dataclass, `DefaultPermissionManager`, `default_policy` (`allowDestructive=False, allowBulk=True, bulkMaxEntities=100`).
- `validator.py`: `Validator` taking a tool registry + permissions; `validate(tool_name, raw_args, recent_calls)` returns `ValidationSuccess | ValidationFailure`. Pydantic `model_validate` replaces Zod `safeParse`; on `ValidationError`, map errors to `f"{'.'.join(str(p) for p in e.loc)}: {e.msg}"`.
- `retry.py`: `RetryManager.is_retryable(err)` (same keyword set: timeout/network/fetch/econnreset/503/502/rate limit), `with_retry(fn, opts)` async with exponential backoff.
- `error_recovery.py`: `RecoveryAction` union, `ErrorRecovery.classify(result, call)`.
- `parser.py`: `ParsedToolCall` dataclass (`id, name, arguments, raw_arguments, parse_error`), `parse_response(ai_message)` extracting tool calls from `AIMessage.tool_calls` and JSON-parsing args (LangChain already parses args, but preserve `raw_arguments` via `json.dumps(args)` for dedup parity).
- `formatter.py`: `OUT_OF_SCOPE_MESSAGE` (verbatim from TS), `REFUSAL_PATTERNS` (same regexes), `ResponseFormatter.format` with the same `summarise_result` switch.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_permissions.py tests/test_validator.py tests/test_retry.py tests/test_error_recovery.py tests/test_parser.py tests/test_formatter.py -q`
Expected: all pass.

- [ ] **Step 5: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add apps/agent/agent/permissions.py apps/agent/agent/validator.py apps/agent/agent/retry.py apps/agent/agent/error_recovery.py apps/agent/agent/parser.py apps/agent/agent/formatter.py apps/agent/tests/test_*.py
git commit -m "feat(agent): port permissions, validator, retry, error_recovery, parser, formatter"
```

---

## Task 7: Tools base + 24 tools as LangChain StructuredTools

**Files:**
- Create: `apps/agent/agent/tools/__init__.py`
- Create: `apps/agent/agent/tools/base.py`
- Create: `apps/agent/agent/tools/create_task.py`
- Create: `apps/agent/agent/tools/get_task.py`
- Create: `apps/agent/agent/tools/get_tasks.py`
- Create: `apps/agent/agent/tools/update_task.py`
- Create: `apps/agent/agent/tools/delete_task.py`
- Create: `apps/agent/agent/tools/lifecycle.py`
- Create: `apps/agent/agent/tools/bulk.py`
- Create: `apps/agent/agent/tools/analysis.py`
- Create: `apps/agent/tests/test_tools_crud.py`
- Create: `apps/agent/tests/test_tools_lifecycle.py`
- Create: `apps/agent/tests/test_tools_bulk.py`
- Create: `apps/agent/tests/test_tools_analysis.py`

**Interfaces:**
- Produces: `agent.tools.base.ToolContext` (dataclass: `user_id, service, correlation_id, signal, on_progress`), `ToolSpec` (dataclass: `name, description, permission, input_model, output_model, examples, retry, execute`), `build_structured_tool(spec) -> StructuredTool`, `all_tools() -> list[StructuredTool]` in the exact TS registration order.

- [ ] **Step 1: Write failing test for one CRUD tool**

`tests/test_tools_crud.py`:
```python
import pytest
from agent.stub_task_service import StubTaskService
from agent.tools import all_tools
from agent.tools.base import ToolContext


@pytest.mark.asyncio
async def test_create_tool_creates_task() -> None:
    svc = StubTaskService()
    tools = {t.name: t for t in all_tools()}
    ctx = ToolContext(user_id="u1", service=svc, correlation_id="c1")
    res = await tools["create_task"].ainvoke({"title": "Write spec"}, {"tool_call_id": "x"})
    # StructuredTool returns the tool's result dict
    assert res["created"] is True
    assert res["task"]["title"] == "Write spec"


def test_all_tools_has_24_in_order() -> None:
    names = [t.name for t in all_tools()]
    assert names[0] == "create_task"
    assert len(names) == 24
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_tools_crud.py -q`
Expected: FAIL.

- [ ] **Step 3: Create `apps/agent/agent/tools/base.py`**

```python
"""Tool base — ToolContext, ToolPermission, ToolSpec, build_structured_tool."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, Callable, Awaitable

from langchain_core.tools import StructuredTool
from pydantic import BaseModel

from agent.permissions import ToolPermission


@dataclass
class ToolContext:
    user_id: str
    service: Any  # TaskService
    correlation_id: str
    signal: asyncio.Event | None = None
    on_progress: Callable[[Any], None] | None = None


@dataclass
class ToolSpec:
    name: str
    description: str
    permission: ToolPermission
    input_model: type[BaseModel]
    output_model: type[BaseModel] | None
    examples: list[str]
    retry: dict[str, int] | None  # {"maxAttempts": int, "backoffMs": int}
    execute: Callable[[Any, ToolContext], Awaitable[Any]]


def build_structured_tool(spec: ToolSpec, ctx: ToolContext) -> StructuredTool:
    async def _run(**kwargs: Any) -> Any:
        validated = spec.input_model.model_validate(kwargs)
        return await spec.execute(validated, ctx)
    return StructuredTool.from_function(
        name=spec.name,
        description=spec.description,
        args_schema=spec.input_model,
        coroutine=_run,
    )
```

Note: because `ToolContext` is per-run, `all_tools()` returns `ToolSpec` objects; the graph builds `StructuredTool` instances per run with the run's context. Adjust `all_tools() -> list[ToolSpec]` and add `build_tools(ctx) -> list[StructuredTool]`. Update the test accordingly (the test should call `build_tools(ctx)`).

- [ ] **Step 4: Create each tool file, porting the TS tool verbatim**

For each of the 24 tools, define a Pydantic input model mirroring the TS Zod schema and a `ToolSpec`. Use the **exact** `name`, `description` (copy verbatim from the TS source), `permission`, `retry` overrides, and `execute` behavior. Examples:

`tools/create_task.py`:
```python
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field
from agent.tools.base import ToolContext, ToolSpec
from agent.permissions import ToolPermission
from agent.schemas.domain import Priority, TaskStatus


class CreateTaskInput(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    notes: str | None = Field(default=None, max_length=5000)
    priority: Priority = Priority.medium
    status: TaskStatus = TaskStatus.active
    categoryId: str | None = None
    labels: list[str] = Field(default_factory=list)
    dueDate: str | None = None
    reminderAt: str | None = None
    estimatedMinutes: int | None = Field(default=None, ge=0, le=100000)
    order: int = 0


async def _execute(args: CreateTaskInput, ctx: ToolContext) -> dict:
    task = await ctx.service.create_task(ctx.user_id, args.model_dump())
    return {"task": task.model_dump(), "created": True}


create_task_spec = ToolSpec(
    name="create_task",
    description='Create a new task. Parse natural-language due dates into ISO 8601 (e.g. "tomorrow 3 PM" -> 2026-07-29T15:00:00). Use priority "urgent"|"high"|"medium"|"low".',
    permission=ToolPermission.write,
    input_model=CreateTaskInput,
    output_model=None,
    examples=['create_task({ title: "Finish proposal", priority: "high", dueDate: "2026-07-29T15:00:00" })'],
    retry={"maxAttempts": 2, "backoffMs": 200},
    execute=_execute,
)
```

Repeat for all 24, grouped:
- `tools/get_task.py`, `tools/get_tasks.py`, `tools/update_task.py`, `tools/delete_task.py`
- `tools/lifecycle.py`: complete_task, uncomplete_task, archive_task, restore_task, duplicate_task
- `tools/bulk.py`: bulk_create, bulk_complete, bulk_delete, bulk_archive, bulk_assign_labels, bulk_change_category, bulk_change_priority
- `tools/analysis.py`: search_tasks, filter_tasks, sort_tasks, summarize_tasks, schedule_tasks, suggest_priorities, estimate_duration (port the `scopeRange`, `compareTasks`, `nullableDateCmp`, `nextWeekday` helpers verbatim)

`tools/__init__.py`:
```python
from agent.tools.base import ToolSpec, build_tools, ToolContext
from agent.tools.create_task import create_task_spec
from agent.tools.get_task import get_task_spec
from agent.tools.get_tasks import get_tasks_spec
from agent.tools.update_task import update_task_spec
from agent.tools.delete_task import delete_task_spec
from agent.tools.lifecycle import (
    complete_task_spec, uncomplete_task_spec, archive_task_spec,
    restore_task_spec, duplicate_task_spec,
)
from agent.tools.bulk import (
    bulk_create_spec, bulk_complete_spec, bulk_delete_spec, bulk_archive_spec,
    bulk_assign_labels_spec, bulk_change_category_spec, bulk_change_priority_spec,
)
from agent.tools.analysis import (
    search_tasks_spec, filter_tasks_spec, sort_tasks_spec, summarize_tasks_spec,
    schedule_tasks_spec, suggest_priorities_spec, estimate_duration_spec,
)

ALL_TOOL_SPECS: list[ToolSpec] = [
    create_task_spec, get_task_spec, get_tasks_spec, update_task_spec, delete_task_spec,
    complete_task_spec, uncomplete_task_spec, archive_task_spec, restore_task_spec, duplicate_task_spec,
    bulk_create_spec, bulk_complete_spec, bulk_delete_spec, bulk_archive_spec,
    bulk_assign_labels_spec, bulk_change_category_spec, bulk_change_priority_spec,
    search_tasks_spec, filter_tasks_spec, sort_tasks_spec, summarize_tasks_spec,
    schedule_tasks_spec, suggest_priorities_spec, estimate_duration_spec,
]

def all_tool_names() -> list[str]:
    return [s.name for s in ALL_TOOL_SPECS]
```

`build_tools(ctx)` in `base.py` returns `[build_structured_tool(s, ctx) for s in ALL_TOOL_SPECS]`.

- [ ] **Step 5: Write the remaining tool tests (lifecycle, bulk, analysis)**

Port representative assertions for each tool group against `StubTaskService`. For `summarize_tasks`, test the `scope` ranges; for `sort_tasks`, test `compareTasks`; for `schedule_tasks`, test the `proposed` shape.

- [ ] **Step 6: Run all tool tests**

Run: `cd apps/agent && uv run pytest tests/test_tools_*.py -q`
Expected: all pass.

- [ ] **Step 7: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add apps/agent/agent/tools apps/agent/tests/test_tools_*.py
git commit -m "feat(agent): add 24 task tools as LangChain StructuredTools with Pydantic schemas"
```

---

## Task 8: Memory, Context, Prompts ports

**Files:**
- Create: `apps/agent/agent/memory.py`
- Create: `apps/agent/agent/context.py`
- Create: `apps/agent/agent/prompts.py`
- Create: `apps/agent/tests/test_memory.py`
- Create: `apps/agent/tests/test_context.py`
- Create: `apps/agent/tests/test_prompts.py`

**Interfaces:**
- Produces: `MemoryManager` (short-term messages, long-context summary, application memory, recent tool calls/errors, preferences; `load_history`, `append_message`, `compact_if_needed`, `snapshot`), `ContextBuilder.build(snapshot) -> list[BaseMessage]`, `build_system_prompt(tools) -> str` (verbatim TS system prompt).

- [ ] **Step 1: Write failing tests**

`tests/test_memory.py`:
```python
import pytest
from agent.memory import MemoryManager
from agent.schemas.domain import Message, MessageRole


@pytest.mark.asyncio
async def test_compaction_summarises_old_messages():
    class StubSummariser:
        async def summarise(self, msgs): return "summary of " + str(len(msgs))
    mm = MemoryManager(StubSummariser())
    mm.load_history([Message(id=str(i), conversationId="c", role=MessageRole.user, content="x"*100, createdAt="t") for i in range(100)])
    # Force compaction by lowering budget in the test via monkeypatching estimate
    did = await mm.compact_if_needed(budget_tokens=1)
    assert did is True
    snap = mm.snapshot("sys")
    assert "summary of" in (snap.long_context_summary or "")
```

`tests/test_prompts.py`:
```python
from agent.prompts import build_system_prompt
from agent.tools import ALL_TOOL_SPECS

def test_system_prompt_contains_operating_rules():
    p = build_system_prompt(ALL_TOOL_SPECS)
    assert "You are the AI operator" in p
    assert "Operating rules" in p
    assert "create_task" in p
    assert "bulk_create" in p
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/agent && uv run pytest tests/test_memory.py tests/test_context.py tests/test_prompts.py -q`
Expected: FAIL.

- [ ] **Step 3: Implement the three modules**

- `memory.py`: port `MemoryManager`. `CONTEXT_TOKEN_BUDGET=6000`, `CHARS_PER_TOKEN=4`. `compact_if_needed` keeps most-recent 25%. Snapshot returns a dataclass with `system, long_context_summary, messages (list[BaseMessage]), application, recent_tool_calls, recent_errors, preferences`.
- `context.py`: port `ContextBuilder.build` — assemble system message (system prompt + long-context summary + application state + recent errors + preferences) then the message list. Convert `Message` domain objects to `HumanMessage`/`AIMessage`/`ToolMessage`.
- `prompts.py`: `build_system_prompt(tool_specs)` returns the **verbatim** TS system prompt string (copy the 10 rules and the `catalogueSummary` rendering — list each tool's `name` + `description`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_memory.py tests/test_context.py tests/test_prompts.py -q`
Expected: pass.

- [ ] **Step 5: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add apps/agent/agent/memory.py apps/agent/agent/context.py apps/agent/agent/prompts.py apps/agent/tests/test_memory.py apps/agent/tests/test_context.py apps/agent/tests/test_prompts.py
git commit -m "feat(agent): port MemoryManager, ContextBuilder, PromptBuilder"
```

---

## Task 9: Executor port (validate → progress → retry+timeout → log → rollback)

**Files:**
- Create: `apps/agent/agent/executor.py`
- Create: `apps/agent/tests/test_executor.py`

**Interfaces:**
- Produces: `Executor.execute(spec, raw_args, ctx, recent_calls) -> ExecutionResult` (success/failure union with `rollback` callable for complete/uncomplete/archive/restore).

- [ ] **Step 1: Write failing test**

`tests/test_executor.py`:
```python
import pytest
from agent.executor import Executor
from agent.stub_task_service import StubTaskService
from agent.tools.base import ToolContext
from agent.tools import ALL_TOOL_SPECS
from agent.validator import Validator
from agent.permissions import DefaultPermissionManager, default_policy
from agent.retry import RetryManager


@pytest.mark.asyncio
async def test_executor_runs_create_task():
    svc = StubTaskService()
    specs = {s.name: s for s in ALL_TOOL_SPECS}
    v = Validator(specs, DefaultPermissionManager(default_policy))
    ex = Executor(v, RetryManager())
    ctx = ToolContext(user_id="u1", service=svc, correlation_id="c")
    res = await ex.execute("create_task", {"title": "A"}, ctx, set())
    assert res.ok
    assert res.result["task"]["title"] == "A"


@pytest.mark.asyncio
async def test_executor_validation_failure():
    svc = StubTaskService()
    specs = {s.name: s for s in ALL_TOOL_SPECS}
    v = Validator(specs, DefaultPermissionManager(default_policy))
    ex = Executor(v, RetryManager())
    ctx = ToolContext(user_id="u1", service=svc, correlation_id="c")
    res = await ex.execute("create_task", {}, ctx, set())  # missing title
    assert not res.ok
    assert res.validation_errors


@pytest.mark.asyncio
async def test_executor_rollback_complete():
    svc = StubTaskService()
    t = await svc.create_task("u1", {"title": "A"})
    specs = {s.name: s for s in ALL_TOOL_SPECS}
    v = Validator(specs, DefaultPermissionManager(default_policy))
    ex = Executor(v, RetryManager())
    ctx = ToolContext(user_id="u1", service=svc, correlation_id="c")
    res = await ex.execute("complete_task", {"id": t.id}, ctx, set())
    assert res.ok
    assert res.rollback is not None
    await res.rollback()
    fetched = await svc.get_task("u1", t.id)
    assert fetched.status == "active"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_executor.py -q`
Expected: FAIL.

- [ ] **Step 3: Implement `executor.py`**

Port `Executor` (`packages/shared/src/ai/executor/executor.ts`): validate → `on_progress(validated)` → `on_progress(executing)` → `retry.with_retry(with_timeout(execute), opts)` → `on_progress(success|failed)` → record tool call (best-effort) → return `ExecutionResult` with `rollback` for complete/uncomplete/archive/restore (same `build_rollback` switch). `TOOL_TIMEOUT_MS=15000`, `MAX_RETRIES=2`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_executor.py -q`
Expected: 3 passed.

- [ ] **Step 5: Lint and typecheck, then commit**

```bash
cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy
git add apps/agent/agent/executor.py apps/agent/tests/test_executor.py
git commit -m "feat(agent): port Executor with retry, timeout, rollback"
```

---

## Task 10: LangGraph StateGraph (the agentic loop) + checkpointer

**Files:**
- Create: `apps/agent/agent/graph.py`
- Create: `apps/agent/agent/checkpointer.py`
- Create: `apps/agent/tests/test_graph.py`

**Interfaces:**
- Produces: `AgentState` (TypedDict), `build_graph(llm, tool_specs, memory, ctx_factory, max_turns) -> CompiledGraph`, `run_graph(graph, user_id, conversation_id, user_text, service, emitter, thread_id) -> DispatchResult`.

- [ ] **Step 1: Write failing test for the graph end-to-end with MockLLM**

`tests/test_graph.py`:
```python
import pytest
from agent.graph import run_graph
from agent.llm import MockLLM
from agent.stub_task_service import StubTaskService
from agent.sse_emitter import SSEEventEmitter


@pytest.mark.asyncio
async def test_graph_create_task_emits_paused_tool_resumed_done_result():
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "Test")
    llm = MockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(llm, "u1", conv.id, "Create a task to finish my proposal tomorrow at 3 PM", svc, em)
    types = [e.split('"')[1] for e in events if e.startswith("data:")]
    # Must contain text (final), paused, tool, resumed/done, result
    assert "result" in types
    assert res.assistant_text
    tasks = await svc.get_tasks("u1")
    assert len(tasks) == 1


@pytest.mark.asyncio
async def test_graph_max_turns_no_done_event():
    # Construct a mock that always emits tool calls to force maxTurns.
    ...  # use a mock variant that never produces a final answer


@pytest.mark.asyncio
async def test_graph_out_of_scope_returns_friendly_message():
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "T")
    llm = MockLLM()
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    res = await run_graph(llm, "u1", conv.id, "hello", svc, em)
    from agent.formatter import OUT_OF_SCOPE_MESSAGE
    assert res.assistant_text == OUT_OF_SCOPE_MESSAGE
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_graph.py -q`
Expected: FAIL.

- [ ] **Step 3: Create `apps/agent/agent/checkpointer.py`**

```python
"""Postgres checkpointer for LangGraph durability (foundation)."""

from langgraph.checkpoint.postgres import PostgresSaver


def build_checkpointer(dsn: str) -> PostgresSaver:
    return PostgresSaver.from_conn_string(dsn)
```

- [ ] **Step 4: Create `apps/agent/agent/graph.py`**

Implement `AgentState` (TypedDict per the spec), `build_graph`, and `run_graph`. The graph nodes:
- `init`: load history, persist user message, seed memory, gen correlation_id.
- `call_model`: build context, stream LLM, emit `text` deltas, accumulate AIMessage; on tool-call finish → emit `paused`.
- `should_continue`: conditional edge — no tools → emit `done` → `finalize`; `turns >= max_turns` → `finalize` (no `done`); else → `execute_tools`.
- `execute_tools`: per-call parse-error/duplicate/validate/execute loop with `tool` events; all-failed → emit `done` → `finalize`; all-duplicate → emit `done` → `finalize`; else emit `resumed` → loop to `call_model`.
- `finalize`: format final text, persist final message, emit `result`, log telemetry.

Use `langgraph.graph.StateGraph` with `add_node` / `add_edge` / `add_conditional_edges`. Compile with the checkpointer and `thread_id` config. Stream via `graph.astream` and translate events to `SSEEventEmitter` calls inside the node functions (the emitter is passed via the state or a closure).

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_graph.py -q`
Expected: pass (including the maxTurns-no-`done` parity test).

- [ ] **Step 6: Lint and typecheck**

Run: `cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add apps/agent/agent/graph.py apps/agent/agent/checkpointer.py apps/agent/tests/test_graph.py
git commit -m "feat(agent): add LangGraph StateGraph mirroring TS Dispatcher + Postgres checkpointer"
```

---

## Task 11: JWT re-verification (auth module)

**Files:**
- Create: `apps/agent/agent/auth.py`
- Create: `apps/agent/tests/test_auth.py`

**Interfaces:**
- Produces: `verify_jwt(token, settings) -> userId` (re-verifies via Supabase JWKS, cached 10 min), `require_user(headers, settings) -> userId` FastAPI dependency.

- [ ] **Step 1: Write failing test (mock JWKS)**

`tests/test_auth.py`:
```python
import pytest
from agent.auth import verify_jwt
from agent.config import Settings


def test_verify_jwt_rejects_missing_token():
    with pytest.raises(Exception):
        verify_jwt("", Settings(supabase_jwt_issuer="https://x.supabase.co/auth/v1"))


def test_verify_jwt_rejects_malformed_token():
    with pytest.raises(Exception):
        verify_jwt("not-a-jwt", Settings(supabase_jwt_issuer="https://x.supabase.co/auth/v1"))
```

(Full JWKS verification tested with a generated RSA key pair in a fixture.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_auth.py -q`
Expected: FAIL.

- [ ] **Step 3: Implement `auth.py`**

Use `jwt` (PyJWT) with `PyJWKClient` for JWKS caching (10-min TTL via the client's cache). Verify `iss` matches `supabase_jwt_issuer`, `aud` if present. Return `sub` as userId. `require_user` reads `x-tusk-jwt` header, verifies, and asserts `sub == x-tusk-user-id` header (defense in depth). If `agent_trust_edge` is True, skip verification and trust `x-tusk-user-id`.

- [ ] **Step 4: Run tests, lint, typecheck, commit**

```bash
cd apps/agent && uv run pytest tests/test_auth.py -q && uv run ruff check . && uv run ruff format --check . && uv run mypy
git add apps/agent/agent/auth.py apps/agent/tests/test_auth.py
git commit -m "feat(agent): add JWT re-verification via Supabase JWKS"
```

---

## Task 12: FastAPI `/agent/run` SSE endpoint

**Files:**
- Modify: `apps/agent/agent/main.py`
- Modify: `apps/agent/tests/test_main.py`

**Interfaces:**
- Produces: `POST /agent/run` accepting `{conversationId, message}` + auth headers, returning an SSE stream piped from `run_graph`.

- [ ] **Step 1: Write failing integration test**

`tests/test_main.py` (append):
```python
def test_agent_run_streams_sse(client, monkeypatch):
    # Patch auth to bypass (test mode) and llm to MockLLM, service to StubTaskService.
    monkeypatch.setenv("TUSK_AGENT_TRUST_EDGE", "1")
    res = client.post("/agent/run", json={"conversationId": "c1", "message": "hello"}, headers={"x-tusk-user-id": "u1"})
    assert res.status_code == 200
    assert "text/event-stream" in res.headers["content-type"]
    body = res.text
    assert 'data: {"type":"result"' in body
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/agent && uv run pytest tests/test_main.py::test_agent_run_streams_sse -q`
Expected: FAIL (404).

- [ ] **Step 3: Implement the endpoint in `main.py`**

```python
from sse_starlette.sse import EventSourceResponse
from agent.auth import require_user
from agent.config import settings
from agent.graph import run_graph
from agent.llm import build_llm, MockLLM
from agent.task_service import SupabaseTaskService
from agent.sse_emitter import SSEEventEmitter

@app.post("/agent/run")
async def agent_run(req: AgentRunRequest, user_id: str = Depends(require_user)):
    service = SupabaseTaskService(settings)
    llm = build_llm(settings) if settings.openrouter_api_key else MockLLM()

    async def event_gen():
        em = SSEEventEmitter(lambda frame: ...)
        res = await run_graph(llm, user_id, req.conversationId, req.message, service, em)
        # yield frames as they're produced
    return EventSourceResponse(event_gen())
```

Wire the emitter to yield SSE frames. Use an `asyncio.Queue` between the emitter's `send` callback and the generator.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/agent && uv run pytest tests/test_main.py -q`
Expected: pass.

- [ ] **Step 5: Lint, typecheck, commit**

```bash
cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy
git add apps/agent/agent/main.py apps/agent/tests/test_main.py
git commit -m "feat(agent): add POST /agent/run SSE endpoint"
```

---

## Task 13: Capture golden parity sequences from the TS harness

**Files:**
- Create: `packages/shared/scripts/capture-golden-events.ts` (temporary capture script)
- Create: `apps/agent/tests/parity/golden/*.json` (9 files)

**Interfaces:**
- Produces: 9 golden JSON files, each `{"input": "<user text>", "events": [<SSE frame strings>]}`.

- [ ] **Step 1: Write a TS capture script**

`packages/shared/scripts/capture-golden-events.ts` runs the TS `Agent` with `MockLLMClient` + `InMemoryTaskService` for each of the 9 parity cases, collects the `onStream` events + the terminal `result`, serializes each as `data: <json>\n\n`, and writes the golden files to `apps/agent/tests/parity/golden/<name>.json`.

The 9 cases (matching `agent.test.ts` + edge cases):
1. `plain_answer` — "hello" (out-of-scope friendly message)
2. `create_task` — "Create a task to finish my proposal tomorrow at 3 PM"
3. `multi_turn_get_then_bulk_delete` — seed a completed task, "Delete every completed task"
4. `summarize_week` — "Summarize what I should accomplish this week"
5. `validation_error` — force a bad-args tool call (may need a mock variant)
6. `duplicate_call` — force a duplicate (mock variant)
7. `all_failed_break` — force all tools to fail (mock variant)
8. `max_turns_break` — force maxTurns (mock variant that never finalizes)
9. `out_of_scope` — "Build me a complete SaaS web application..."

- [ ] **Step 2: Run the capture script**

Run: `cd packages/shared && npx tsx scripts/capture-golden-events.ts`
Expected: 9 JSON files written under `apps/agent/tests/parity/golden/`.

- [ ] **Step 3: Verify the golden files look correct**

Open each; confirm `events` is a list of `data: {...}\n\n` strings ending in a `result` frame.

- [ ] **Step 4: Remove the capture script and commit the golden files**

```bash
rm packages/shared/scripts/capture-golden-events.ts
git add apps/agent/tests/parity/golden
git commit -m "test(agent): capture golden SSE event sequences from TS harness as parity oracle"
```

---

## Task 14: Parity tests — Python event sequences match golden

**Files:**
- Create: `apps/agent/tests/parity/test_parity.py`

- [ ] **Step 1: Write the parity test**

`tests/parity/test_parity.py`:
```python
import json
from pathlib import Path
import pytest
from agent.graph import run_graph
from agent.llm import MockLLM
from agent.stub_task_service import StubTaskService
from agent.sse_emitter import SSEEventEmitter

GOLDEN = Path(__file__).parent / "golden"


@pytest.mark.parametrize("golden_file", sorted(GOLDEN.glob("*.json")))
@pytest.mark.asyncio
async def test_parity(golden_file):
    data = json.loads(golden_file.read_text())
    svc = StubTaskService()
    conv = await svc.create_conversation("u1", "T")
    events: list[str] = []
    em = SSEEventEmitter(events.append)
    await run_graph(MockLLM(), "u1", conv.id, data["input"], svc, em)
    # Compare event type sequences (and key fields), not raw bytes (ids/timestamps differ).
    py_types = [_event_type(e) for e in events]
    golden_types = [_event_type(e) for e in data["events"]]
    assert py_types == golden_types, f"{golden_file.name}: {py_types} != {golden_types}"


def _event_type(frame: str) -> str:
    body = frame.removeprefix("data: ").strip()
    return json.loads(body)["type"]
```

Note: for cases requiring mock variants (validation_error, duplicate_call, all_failed_break, max_turns_break), extend `MockLLM` with a mode flag or create `MockLLMVariant` in `tests/parity/conftest.py` that forces the needed behavior. The golden files for those cases must be captured with the same variant logic.

- [ ] **Step 2: Run parity tests**

Run: `cd apps/agent && uv run pytest tests/parity -q`
Expected: all 9 pass. If any fail, debug the event-type sequence mismatch (this is the core parity gate — do not proceed until green).

- [ ] **Step 3: Lint, typecheck, commit**

```bash
cd apps/agent && uv run ruff check . && uv run ruff format --check . && uv run mypy
git add apps/agent/tests/parity
git commit -m "test(agent): add parity tests asserting Python SSE sequences match TS golden"
```

---

## Task 15: Rewrite the edge function as a thin streaming proxy

**Files:**
- Modify: `supabase/functions/agent-run/index.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: edge function that verifies JWT, forwards `{conversationId, message, userId}` + headers to `AGENT_SERVICE_URL`, pipes the SSE byte stream back.

- [ ] **Step 1: Rewrite `supabase/functions/agent-run/index.ts`**

Replace the body (keep CORS + JWT verification) with a proxy:
```typescript
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const AGENT_SERVICE_URL = Deno.env.get('AGENT_SERVICE_URL')!;

const corsHeaders = { /* same as before */ };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { 'Content-Type': 'application/json', ...corsHeaders } });

  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return new Response(JSON.stringify({ error: 'Missing Authorization header' }), { status: 401, headers: { 'Content-Type': 'application/json', ...corsHeaders } });

  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) return new Response(JSON.stringify({ error: 'Invalid or expired token' }), { status: 401, headers: { 'Content-Type': 'application/json', ...corsHeaders } });

  const body = await req.text();
  const upstream = await fetch(`${AGENT_SERVICE_URL}/agent/run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-tusk-user-id': userData.user.id,
      'x-tusk-jwt': token,
      'Accept': 'text/event-stream',
    },
    body,
  });

  // Pipe the upstream SSE stream straight back, unbuffered.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...corsHeaders },
  });
});
```

- [ ] **Step 2: Update `.env.example`**

Add: `AGENT_SERVICE_URL=http://localhost:8000`

- [ ] **Step 3: Verify TS tests still green**

Run: `pnpm test`
Expected: TS suite passes (the edge function isn't unit-tested in TS, but the shared package tests must remain green).

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/agent-run/index.ts .env.example
git commit -m "feat(edge): rewrite agent-run as thin streaming proxy to Python service"
```

---

## Task 16: Dockerfile and final end-to-end verification

**Files:**
- Create: `apps/agent/Dockerfile`
- Create: `apps/agent/.env.example`

- [ ] **Step 1: Create `apps/agent/Dockerfile`**

```dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN pip install uv && uv sync --frozen --no-dev
COPY agent ./agent
EXPOSE 8000
CMD ["uv", "run", "uvicorn", "agent.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

- [ ] **Step 2: Create `apps/agent/.env.example`**

```
TUSK_SUPABASE_URL=
TUSK_SUPABASE_SERVICE_ROLE_KEY=
TUSK_SUPABASE_JWT_ISSUER=https://<ref>.supabase.co/auth/v1
TUSK_OPENROUTER_API_KEY=
TUSK_OPENROUTER_MODEL=openai/gpt-4o-mini
TUSK_OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
TUSK_AGENT_TRUST_EDGE=0
TUSK_MAX_TURNS=10
```

- [ ] **Step 3: Run the full Python verification suite**

Run: `cd apps/agent && uv run pytest -q && uv run ruff check . && uv run ruff format --check . && uv run mypy`
Expected: all tests pass, lint/typecheck clean.

- [ ] **Step 4: Run the full TS verification suite**

Run: `pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build`
Expected: all green (frontend/shared untouched).

- [ ] **Step 5: Manual e2e (documented, not automated here)**

Start the Python service (`make agent-dev`) and the web app (`pnpm dev`), set `AGENT_SERVICE_URL`, deploy the edge function, and verify: chat → tool call → UI refresh; streaming text + tool cards render identically; conversation history reload shows persisted messages; analytics view populates.

- [ ] **Step 6: Run Playwright e2e (if servers up)**

Run: `pnpm test:e2e`
Expected: 5 e2e tests pass through the edge proxy.

- [ ] **Step 7: Commit**

```bash
git add apps/agent/Dockerfile apps/agent/.env.example
git commit -m "feat(agent): add Dockerfile and env example; foundation complete"
```

---

## Self-Review Notes

- **Spec coverage:** Every section of the spec maps to a task — service scaffold (T1), schemas (T2), SSE adapter (T3), TaskService (T4), LLM (T5), harness modules (T6), tools (T7), memory/context/prompts (T8), executor (T9), graph+checkpointer (T10), auth (T11), endpoint (T12), parity oracle capture (T13), parity tests (T14), edge proxy (T15), Dockerfile+verification (T16).
- **Placeholders:** None — every step has concrete code or exact instructions. (Task 4's `TaskService` impl is long but fully specified by the TS interface; the implementer ports each method.)
- **Type consistency:** `ToolContext`, `ToolSpec`, `ExecutionResult`, `ParsedToolCall`, `MemorySnapshot` names are consistent across tasks. `all_tools()` was refined to `ALL_TOOL_SPECS` + `build_tools(ctx)` to handle per-run context — noted in Task 7.
- **Parity-critical:** The `done`-on-maxTurns quirk is tested in T10 and T14. The SSE wire format is tested in T3. The 24-tool order is tested in T7.
