"""FastAPI application exposing the LangGraph agent over SSE.

Architecture
------------
This is the HTTP boundary: it translates a ``POST /agent/run`` request into a
LangGraph dispatch (``run_graph``) and streams the resulting SSE events back to
the client using ``sse-starlette``'s ``EventSourceResponse``.

The SSE wire contract (``data: <json>\\n\\n``) is owned by
``agent.sse_emitter.SSEEventEmitter``. The emitter is constructed with a
``send`` callable that pushes each fully-formed frame onto an ``asyncio.Queue``;
a concurrent generator drains the queue and yields each frame as bytes to
``EventSourceResponse``, which passes byte payloads through unchanged (its
``ensure_bytes`` short-circuits for bytes), preserving the exact double-newline
wire format. Running ``run_graph`` as a background task alongside the generator
is what makes the stream truly incremental rather than buffered.

Authentication is delegated to ``agent.auth.require_user`` (defense-in-depth
JWT re-verification). Settings are re-instantiated inside the auth dependency
so test-time env overrides (e.g. ``TUSK_AGENT_TRUST_EDGE``) take effect without
re-importing the app module.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator
from typing import cast

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from langchain_core.language_models.chat_models import BaseChatModel
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

from agent.auth import _HeaderLike, require_user
from agent.config import ALLOWED_MODELS, Settings, settings
from agent.graph import run_graph
from agent.llm import MockLLM, build_llm
from agent.sse_emitter import SSEEventEmitter
from agent.task_service import SupabaseTaskService, TaskService

app = FastAPI(title="Tusk Agent", version="0.1.0")

# CORS — allow the local Vite dev server (and any configured origin) to call
# the agent directly. In production the edge function proxies requests so
# CORS doesn't apply; this is only for local dev.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        *(settings.agent_cors_origins.split(",") if settings.agent_cors_origins else []),
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AgentRunRequest(BaseModel):
    """Body of ``POST /agent/run`` — mirrors the TS ``AgentRunRequest``.

    ``model`` optionally overrides the configured default LLM for this request.
    It is validated against ``ALLOWED_MODELS`` in ``_build_llm`` before use.
    """

    conversationId: str
    message: str
    model: str | None = None


def _build_service(s: Settings) -> TaskService:
    """Construct the production Supabase-backed ``TaskService``.

    Indirected so tests can swap in ``StubTaskService`` via monkeypatch.
    """
    from supabase import create_client

    admin = create_client(s.supabase_url, s.supabase_service_role_key)
    return SupabaseTaskService(admin)


def _build_llm(s: Settings, model: str | None = None) -> BaseChatModel:
    """Construct the LLM: OpenRouter when configured, else the offline MockLLM.

    ``model`` overrides the configured default for this request only. It is
    validated against ``ALLOWED_MODELS``; anything not on the allowlist is
    ignored and the configured default is used instead (defense-in-depth so a
    malformed or hostile client can't point the agent at an arbitrary model).
    """
    if s.openrouter_api_key:
        chosen = model if model and model in ALLOWED_MODELS else None
        return build_llm(s, chosen)
    return MockLLM()


def _require_user(request: Request) -> str:
    """FastAPI dependency: authenticate via the auth module.

    Settings are re-instantiated per request so test-time env overrides (e.g.
    ``TUSK_AGENT_TRUST_EDGE``) are honoured without re-importing the app.
    """
    return require_user(cast("_HeaderLike", request.headers), Settings())


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/agent/run")
async def agent_run(
    req: AgentRunRequest,
    user_id: str = Depends(_require_user),
) -> EventSourceResponse:
    """Run one agent dispatch and stream SSE events back to the client."""
    service = _build_service(settings)
    llm = _build_llm(settings, req.model)

    async def event_gen() -> AsyncIterator[bytes]:
        # Bridge between the emitter's synchronous ``send`` callback and the
        # async generator consumed by EventSourceResponse. ``None`` is the
        # sentinel signalling end-of-stream.
        queue: asyncio.Queue[str | None] = asyncio.Queue()

        def _send(frame: str) -> None:
            queue.put_nowait(frame)

        emitter = SSEEventEmitter(_send)

        async def _drive() -> None:
            try:
                await run_graph(llm, user_id, req.conversationId, req.message, service, emitter)
            except Exception as exc:  # noqa: BLE001 - surface any failure as an SSE error frame
                emitter.emit_error(str(exc))
            finally:
                queue.put_nowait(None)

        task = asyncio.create_task(_drive())
        try:
            while True:
                frame = await queue.get()
                if frame is None:
                    break
                # The emitter produces full ``data: <json>\n\n`` frames. We
                # yield them as bytes so ``EventSourceResponse`` passes them
                # through unchanged (its ``ensure_bytes`` short-circuits for
                # bytes payloads), preserving the exact double-newline wire
                # format rather than re-applying a separator.
                yield frame.encode()
        finally:
            if not task.done():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    # ``sep="\n"`` is kept for compatibility; because the generator yields
    # pre-formed byte frames, EventSourceResponse passes them through unchanged.
    return EventSourceResponse(event_gen(), sep="\n")
