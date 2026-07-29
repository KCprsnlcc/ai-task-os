"""Tests for the RetryManager port (retry.py)."""

from __future__ import annotations

import pytest

from agent.retry import RetryManager


def test_is_retryable_timeout() -> None:
    rm = RetryManager()
    assert rm.is_retryable(TimeoutError("timeout")) is True


def test_is_retryable_network() -> None:
    rm = RetryManager()
    assert rm.is_retryable(ConnectionError("network error")) is True


def test_is_retryable_fetch() -> None:
    rm = RetryManager()
    assert rm.is_retryable(RuntimeError("fetch failed")) is True


def test_is_retryable_econnreset() -> None:
    rm = RetryManager()
    assert rm.is_retryable(ConnectionResetError("ECONNRESET")) is True


def test_is_retryable_503() -> None:
    rm = RetryManager()
    assert rm.is_retryable(RuntimeError("503 service unavailable")) is True


def test_is_retryable_502() -> None:
    rm = RetryManager()
    assert rm.is_retryable(RuntimeError("502 bad gateway")) is True


def test_is_retryable_rate_limit() -> None:
    rm = RetryManager()
    assert rm.is_retryable(RuntimeError("rate limit exceeded")) is True


def test_not_retryable_value_error() -> None:
    rm = RetryManager()
    assert rm.is_retryable(ValueError("bad input")) is False


def test_not_retryable_non_error() -> None:
    rm = RetryManager()
    assert rm.is_retryable("just a string") is False


@pytest.mark.asyncio
async def test_retries_on_timeout_then_succeeds() -> None:
    rm = RetryManager()
    calls = {"n": 0}

    async def fn() -> str:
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

    async def fn() -> str:
        raise ValueError("bad input")

    with pytest.raises(ValueError):
        await rm.with_retry(fn, {"maxAttempts": 3, "backoffMs": 1})


@pytest.mark.asyncio
async def test_exhausts_attempts_then_raises() -> None:
    rm = RetryManager()
    calls = {"n": 0}

    async def fn() -> str:
        calls["n"] += 1
        raise TimeoutError("timeout")

    with pytest.raises(TimeoutError):
        await rm.with_retry(fn, {"maxAttempts": 3, "backoffMs": 1})
    assert calls["n"] == 3


@pytest.mark.asyncio
async def test_succeeds_first_attempt() -> None:
    rm = RetryManager()

    async def fn() -> str:
        return "ok"

    r = await rm.with_retry(fn, {"maxAttempts": 3, "backoffMs": 1})
    assert r.result == "ok"
    assert r.attempts == 1
