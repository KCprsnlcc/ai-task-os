/**
 * AI Agent Harness — public API.
 *
 * Everything needed to run the agent is exported from here. The harness is
 * framework-agnostic: it has no React/DOM/Node-specific imports and can run in
 * the browser (with an HTTP-backed TaskService) or on the server.
 */

export * from './types';
export * from './plugin';
export * from './agent';
export * from './registry/tool-registry';
export * from './permissions/permission-manager';
export * from './validator/validator';
export * from './retry/retry-manager';
export * from './executor/executor';
export * from './memory/memory-manager';
export * from './context/context-builder';
export * from './prompts/prompt-builder';
export * from './parser/response-parser';
export * from './formatter/response-formatter';
export * from './error/error-recovery';
export * from './streaming/streaming-manager';
export * from './planner/planner';
export * from './telemetry/telemetry';
export * from './dispatcher/dispatcher';
export * from './client/openrouter-client';
export * from './client/mock-client';
export * from './tools';
export * from './json-schema';
