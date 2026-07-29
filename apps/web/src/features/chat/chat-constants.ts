/**
 * Shared chat-feature constants. Co-located with the chat UI so the Composer
 * suggestions and the out-of-scope card in MessageItem stay in sync.
 */

import { OUT_OF_SCOPE_MESSAGE } from '@tusk/shared';

/** Quick-action suggestion chips shown in the Composer and out-of-scope card. */
export const SUGGESTIONS = [
  'Create a task to finish my proposal tomorrow at 3 PM',
  'Delete every completed task',
  'Show only urgent work',
  'Summarize what I should accomplish this week',
] as const;

/** The friendly out-of-scope message sourced from the shared formatter. */
export const OUT_OF_SCOPE_TEXT = OUT_OF_SCOPE_MESSAGE;

/** Threshold (chars) above which a message is collapsed behind "Show more". */
export const COLLAPSE_THRESHOLD = 600;

/** Hard max length for an outgoing message. Protects context/cost and UI. */
export const MAX_MESSAGE_LENGTH = 4000;

/** Length at which the live counter starts showing in the Composer. */
export const MESSAGE_COUNTER_THRESHOLD = 3200;
