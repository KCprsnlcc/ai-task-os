/**
 * @ai-task-os/shared — public entrypoint.
 *
 * Re-exports the domain schemas/types and the AI Agent Harness. Importers
 * should prefer the subpath exports (`@ai-task-os/shared/ai`, `/schemas`,
 * `/tools`) for tree-shaking, but this barrel is convenient for first use.
 */

export * from './schemas/domain';
export * from './constants';
export * from './ai';
