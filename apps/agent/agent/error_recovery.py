"""ErrorRecovery — decide what to do when a tool execution or LLM call fails.

Architecture
------------
Single concern: decide what to do when a tool execution or LLM call fails.
Strategies:

* retryable transient error → re-queue the call (handled by RetryManager
  inside the Executor; this module classifies higher-level recovery).
* validation/permission failure → surface to user, do not retry.
* parse failure (bad JSON from model) → ask the model to correct via a
  tool-role error message fed back into the next turn.
* all tools failed in a turn → stop and report.

Ported verbatim in behaviour from
``packages/shared/src/ai/error/error-recovery.ts``.

This module re-exports ``ParsedToolCall`` from ``agent.parser`` and defines
a structural ``ExecutionResult`` union mirroring the TS
``ExecutionSuccess | ExecutionFailure`` types (the full Executor lands in a
later task).
"""

from __future__ import annotations

from typing import Any, Literal, NotRequired, TypedDict

from agent.parser import ParsedToolCall


class ExecutionSuccess(TypedDict):
    ok: Literal[True]
    toolName: str
    args: Any
    result: Any
    durationMs: int
    attempts: int


class ExecutionFailure(TypedDict):
    ok: Literal[False]
    toolName: str
    args: Any
    error: str
    durationMs: int
    attempts: int
    validationErrors: NotRequired[list[str]]
    requiresConfirmation: NotRequired[bool]


ExecutionResult = ExecutionSuccess | ExecutionFailure


# ``RecoveryAction`` is a discriminated union. In Python we model it as
# TypedDicts sharing a ``kind`` literal discriminator.
class AbortAction(TypedDict):
    kind: Literal["abort"]
    message: str


class ReportAndContinueAction(TypedDict):
    kind: Literal["report_and_continue"]
    message: str


class RetryWithFeedbackAction(TypedDict):
    kind: Literal["retry_with_feedback"]
    feedback: str
    call: ParsedToolCall


RecoveryAction = AbortAction | ReportAndContinueAction | RetryWithFeedbackAction


class ErrorRecovery:
    """Classify an execution result into a recovery action."""

    def classify(self, result: ExecutionResult, call: ParsedToolCall) -> RecoveryAction:
        if result["ok"]:
            return {"kind": "report_and_continue", "message": ""}

        validation_errors = result.get("validationErrors")
        if validation_errors:
            # Validation/permission failure: tell the model what was wrong so
            # it can correct on the next turn (max one correction attempt — the
            # Dispatcher caps retries).
            return {
                "kind": "retry_with_feedback",
                "feedback": (
                    f'Tool "{call.name}" failed validation: '
                    f"{'; '.join(validation_errors)}. "
                    "Correct the arguments and try again, or explain why you cannot."
                ),
                "call": call,
            }

        # Transient/execution error: report and let the model decide.
        return {
            "kind": "report_and_continue",
            "message": f'Tool "{call.name}" failed: {result["error"]}',
        }
