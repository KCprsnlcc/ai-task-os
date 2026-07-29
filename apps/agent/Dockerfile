# syntax=docker/dockerfile:1.7
# Multi-stage build for the Tusk LangGraph agent service.
#
# Builder stage: install uv, sync dependencies, compile bytecode.
# Runtime stage: slim Python image, copy app + deps, non-root user, uvicorn.

ARG PYTHON_VERSION=3.11-slim

# ---------------------------------------------------------------------------
# Builder
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION} AS builder

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

# Install uv with a pinned version for reproducible builds.
ADD --chmod=755 https://astral.sh/uv/0.5.11/install.sh /uv-install.sh
RUN sh /uv-install.sh && rm /uv-install.sh

# Sync dependencies first (cached layer). --no-dev skips test/lint tooling.
COPY pyproject.toml uv.lock ./
RUN /root/.local/bin/uv sync --frozen --no-dev

# Copy application source and compile bytecode.
COPY agent ./agent
RUN /root/.local/bin/uv sync --frozen --no-dev

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION} AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/app/.venv/bin:${PATH}"

WORKDIR /app

# Create a non-root user and group for security.
RUN groupadd --system --gid 1001 tusk \
    && useradd --system --uid 1001 --gid tusk --home-dir /app --shell /usr/sbin/nologin tusk

# Copy the virtualenv (with compiled bytecode) and application source.
COPY --from=builder --chown=tusk:tusk /app/.venv /app/.venv
COPY --chown=tusk:tusk agent ./agent

USER tusk

EXPOSE 8000

# Run uvicorn from the virtualenv directly (no uv needed at runtime).
CMD ["uvicorn", "agent.main:app", "--host", "0.0.0.0", "--port", "8000"]
