# AI-Generated Follow-up Suggestion Chips

**Date:** 2026-07-29
**Status:** Approved

## Problem

After the AI responds, the user has to type their next message from scratch.
The static `SUGGESTIONS` chips in the Composer are generic starters ("Create a
task to finish my proposal tomorrow at 3 PM") that don't adapt to the current
conversation. When the AI asks a clarifying question ("What priority?"), the
user has to re-type an answer the AI already implied.

## Solution

After every AI response, the agent makes one extra lightweight LLM call to
generate 2-4 follow-up suggestion chips that appear above the chat input. The
AI declares each batch as `single` or `multi` mode:

- **single** — clicking a chip sends it immediately as the next user message.
  Used when the AI's response is a question with distinct choices
  ("high / medium / low").
- **multi** — chips toggle on/off; selected chip text plus any typed text
  combine and send together on Enter. Used when the user might want to combine
  multiple answers or add their own context.

Suggestions are **ephemeral** (in-memory only, gone on reload). The existing
static `SUGGESTIONS` chips still show when the input is empty AND no AI
suggestions are present.

## Architecture (3 layers)

### 1. Agent side (`apps/agent`)

**New module: `agent/suggestions.py`**

```python
async def generate_suggestions(
    llm: BaseChatModel,
    conversation_history: list[BaseMessage],
    final_text: str,
) -> dict | None:
    """Call the LLM to produce 2-4 follow-up suggestions.

    Returns {"mode": "single"|"multi", "items": ["...", "..."]} or None on
    failure / malformed output.
    """
```

Prompt (tight, JSON-only):

> Given this conversation and the assistant's last response, generate 2-4
> short follow-up suggestions the user might say next. Output JSON only:
> `{"mode": "single"|"multi", "items": ["...", "..."]}`.
>
> - Use `single` when the last response is a question with distinct choices
>   (make the items the choices, e.g. "high", "medium", "low").
> - Use `multi` when the user might want to combine multiple answers or add
>   their own context.
> - Keep each item under 60 characters. No quotes, no numbering, no
>   punctuation at the end.

**New SSE event: `SuggestionsEvent`**

Added to `agent/schemas/events.py`:

```python
class SuggestionsEvent(BaseModel):
    type: Literal["suggestions"] = "suggestions"
    mode: Literal["single", "multi"]
    items: list[str]
```

Added to `agent/sse_emitter.py`:

```python
def emit_suggestions(self, mode: str, items: list[str]) -> None:
    self._emit(SuggestionsEvent(mode=mode, items=items))
```

**New graph node: `_generate_suggestions_node`**

Runs after `_finalize_node`. Calls `generate_suggestions`, emits the
`suggestions` event. Best-effort: on any error, no event is emitted (chips
just don't appear). The `result` event is emitted first (unchanged), then
`suggestions` is emitted, then the stream closes.

Graph topology change:

```
finalize → generate_suggestions → END
```

### 2. Shared types (`packages/shared`)

Add to the `StreamingEvent` union in
`packages/shared/src/ai/streaming/streaming-manager.ts`:

```typescript
| { type: 'suggestions'; mode: 'single' | 'multi'; items: string[] }
```

### 3. Web frontend (`apps/web`)

**`agent-store.ts`**

New state fields:

```typescript
suggestions: { mode: 'single' | 'multi'; items: string[] } | null;
selectedSuggestions: string[];
```

New actions:

- `setSuggestions(s: {mode, items} | null)` — replaces suggestions, resets
  `selectedSuggestions` to `[]`.
- `toggleSuggestion(text: string)` — adds/removes a text from
  `selectedSuggestions` (multi mode only).
- `clearSuggestions()` — sets `suggestions` to null, `selectedSuggestions`
  to `[]`.

`applyEvent` handles the `suggestions` event by calling `setSuggestions`.
`reset`, `loadMessages`, and `finalizeAssistant` clear suggestions.

**`agent-client.ts`**

No change needed — `suggestions` events are non-`result` events, already
passed through to `onEvent`.

**`Composer.tsx`**

Replace the static `SUGGESTIONS` block with logic that prioritizes
AI-generated suggestions:

1. When `suggestions` is present and input is empty and not busy:
   - **single** mode: chips render with a send-arrow icon; click →
     `send(chipText, model)` immediately.
   - **multi** mode: chips render as toggleable (highlighted when selected);
     the textarea stays editable; Enter sends
     `selectedChips.join(" ") + (typedText ? " " + typedText : "")`. A small
     "X" button clears the suggestions.
2. When `suggestions` is null and input is empty → fall back to the existing
   static `SUGGESTIONS`.

## Data flow

```
finalize → emit_result → _generate_suggestions_node → emit_suggestions → stream close
                                                                              ↓
agent-client parses "suggestions" event → onEvent → agent-store.setSuggestions
                                                              ↓
Composer reads suggestions from store → renders chips (single/multi)
                                                              ↓
user clicks (single) → send()  OR  user toggles + types + Enter (multi) → send()
```

## Error handling

- LLM call for suggestions fails/times out → no `suggestions` event emitted →
  Composer falls back to static chips. No user-facing error.
- LLM returns malformed JSON → `generate_suggestions` catches and returns
  `None` → no event.
- Suggestion generation adds ~1-2s latency after the final response. The
  response text is already shown (via `result` event), so the user can read
  it while suggestions generate. The chips pop in when ready.

## Testing

- Unit test `generate_suggestions` with a mock LLM returning valid/invalid
  JSON.
- Unit test the graph emits `suggestions` after `result`.
- Unit test `agent-store` handles `suggestions` event and `toggleSuggestion`.
- Manual e2e: ask "create a task" → AI asks "what priority?" → single-mode
  chips appear with priority options → click sends immediately.

## Out of scope

- Persisting suggestions to DB (ephemeral by design).
- Streaming the suggestion generation (it's a quick call, not worth the
  complexity).
- TS agent parity (the TS dispatcher is legacy; only the Python agent is
  actively used).
