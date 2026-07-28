"""RetryManager — retry policies with exponential backoff.

Architecture
------------
Single concern: retry policies with exponential backoff. The Executor uses
this to wrap tool execution. Retries are skipped for validation/permission
errors (non-retryable) and for destructive tools with maxAttempts=1.

Ported verbatim in behaviour from
``packages/shared/src/ai/retry/retry-manager.ts``.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Generic, TypeVar

T = TypeVar("T")


@dataclass(frozen=True)
class RetryOptions:
    max_attempts: int
    backoff_ms: int


@dataclass(frozen=True)
class RetryOutcome(Generic[T]):
    result: T
    attempts: int


class RetryManager:
    """Retry transient failures with exponential backoff."""

    def is_retryable(self, error: Any) -> bool:
        """Return True if the error is worth retrying (transient)."""
        if isinstance(error, Exception):
            text = str(error).lower()
            # Network / timeout / 5xx-style errors are retryable.
            return (
                "timeout" in text
                or "network" in text
                or "fetch" in text
                or "econnreset" in text
                or "503" in text
                or "502" in text
                or "rate limit" in text
            )
        return False

    async def with_retry(
        self,
        fn: Callable[[], Awaitable[T]],
        opts: RetryOptions | dict[str, Any],
    ) -> RetryOutcome[T]:
        """Run ``fn`` with retries; return result + attempt count.

        ``opts`` may be a ``RetryOptions`` dataclass or a dict with
        ``maxAttempts``/``backoffMs`` keys (camelCase, matching the TS API).
        """
        max_attempts, backoff_ms = _parse_opts(opts)
        attempt = 0
        last_error: Any = None
        while attempt < max_attempts:
            try:
                result = await fn()
                return RetryOutcome(result=result, attempts=attempt + 1)
            except Exception as err:  # noqa: BLE001 - re-raised below
                last_error = err
                if not self.is_retryable(err) or attempt == max_attempts - 1:
                    break
                delay = backoff_ms * (2**attempt)
                await _sleep(delay)
                attempt += 1
        raise last_error


def _parse_opts(opts: RetryOptions | dict[str, Any]) -> tuple[int, int]:
    if isinstance(opts, RetryOptions):
        return opts.max_attempts, opts.backoff_ms
    # Dict form — accept camelCase keys for TS parity.
    max_attempts = int(opts.get("maxAttempts") or opts.get("max_attempts") or 1)
    backoff_ms = int(opts.get("backoffMs") or opts.get("backoff_ms") or 0)
    return max_attempts, backoff_ms


async def _sleep(ms: int) -> None:
    await asyncio.sleep(ms / 1000.0)
