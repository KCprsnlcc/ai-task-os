/**
 * StreamingManager
 *
 * Single concern: coordinate streaming text deltas to the UI while an LLM
 * completion is in flight, and manage the pause/resume semantics around tool
 * calls.
 *
 * In the OpenAI/OpenRouter tool-calling protocol, a streamed completion either
 * ends with `finish_reason: stop` (final prose) or `finish_reason: tool_calls`
 * (the model wants to call tools). When tools are requested:
 *   1. The StreamingManager pauses text delivery (emits a `paused` event).
 *   2. The Dispatcher executes the tools.
 *   3. The Dispatcher resumes by issuing another completion turn that includes
 *      the tool results, streaming the model's follow-up prose.
 *
 * The UI receives events through the `onEvent` callback and never blocks: text
 * deltas render immediately, tool execution renders as status cards, and the
 * final confirmation streams in afterwards.
 */

export type StreamingEvent =
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'paused'; reason: 'tool_calls' }
  | { type: 'tool'; toolName: string; status: 'validated' | 'executing' | 'success' | 'failed'; message?: string }
  | { type: 'resumed' }
  | { type: 'done'; content: string }
  | { type: 'error'; message: string }
  | { type: 'suggestions'; mode: 'single' | 'multi'; items: string[] };

export class StreamingManager {
  private buffer = '';
  private active = true;
  private readonly onEvent: (e: StreamingEvent) => void;

  constructor(onEvent: (e: StreamingEvent) => void) {
    this.onEvent = onEvent;
  }

  /** Feed a text delta from the LLM client. */
  pushDelta(delta: string): void {
    if (!this.active) return;
    this.buffer += delta;
    this.onEvent({ type: 'text', delta });
  }

  /** Signal that the model requested tool calls; pause text delivery. */
  pauseForTools(): void {
    this.active = false;
    this.onEvent({ type: 'paused', reason: 'tool_calls' });
  }

  /** Emit a tool execution progress event. */
  toolEvent(e: Extract<StreamingEvent, { type: 'tool' }>): void {
    this.onEvent(e);
  }

  /** Resume text delivery for the follow-up turn. */
  resume(): void {
    this.active = true;
    this.onEvent({ type: 'resumed' });
  }

  /** Finalise the stream with the full content. */
  done(): void {
    this.onEvent({ type: 'done', content: this.buffer });
  }

  error(message: string): void {
    this.onEvent({ type: 'error', message });
  }

  get buffered(): string {
    return this.buffer;
  }
}
