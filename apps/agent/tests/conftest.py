"""Shared pytest fixtures."""

import pytest
from fastapi.testclient import TestClient

from agent.main import app


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)
