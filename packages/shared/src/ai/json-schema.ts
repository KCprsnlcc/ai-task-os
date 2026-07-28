/**
 * Minimal Zod → JSON Schema bridge.
 *
 * Delegates to `zod-to-json-schema` (stable, widely used) and strips the
 * `$schema` anchor so the output is clean for OpenAI/OpenRouter tool defs.
 */

import { zodToJsonSchema as convert } from 'zod-to-json-schema';
import type { z } from 'zod';

/**
 * Convert a Zod schema to a JSON Schema suitable for OpenAI/OpenRouter tool
 * definitions. Uses the OpenAPI 3 target, which inlines `$ref`s — OpenAI's
 * function-calling spec does not support `$ref`/`definitions`.
 */
export function zodToJsonSchema(schema: z.ZodType<unknown>): Record<string, unknown> {
  const out = convert(schema, { target: 'openApi3' }) as Record<string, unknown>;
  if ('$schema' in out) delete out.$schema;
  if ('definitions' in out) delete out.definitions;
  return out;
}
