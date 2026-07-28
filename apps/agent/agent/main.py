"""FastAPI application exposing the LangGraph agent over SSE."""

from fastapi import FastAPI

app = FastAPI(title="Tusk Agent", version="0.1.0")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
