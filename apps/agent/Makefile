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
