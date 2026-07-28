import { describe, it, expect } from 'vitest';
import { ToolRegistry } from '../registry/tool-registry';
import { allTools, createTaskTool } from '../tools';

describe('ToolRegistry', () => {
  it('registers and looks up tools', () => {
    const reg = new ToolRegistry([createTaskTool]);
    expect(reg.has('create_task')).toBe(true);
    expect(reg.get('create_task')?.name).toBe('create_task');
    expect(reg.list()).toHaveLength(1);
  });

  it('rejects duplicate registration', () => {
    const reg = new ToolRegistry([createTaskTool]);
    expect(() => reg.register(createTaskTool)).toThrow(/already registered/);
  });

  it('emits LLM tool definitions with JSON schema parameters', () => {
    const reg = new ToolRegistry([createTaskTool]);
    const defs = reg.toLLMTools();
    expect(defs).toHaveLength(1);
    expect(defs[0]?.function.name).toBe('create_task');
    expect(defs[0]?.function.parameters).toBeTypeOf('object');
    expect(defs[0]?.function.parameters).toHaveProperty('type');
  });

  it('catalogueSummary lists every tool', () => {
    const reg = new ToolRegistry(allTools);
    const summary = reg.catalogueSummary();
    expect(summary).toContain('create_task');
    expect(summary).toContain('bulk_delete');
    expect(summary).toContain('summarize_tasks');
  });

  it('unregisters tools', () => {
    const reg = new ToolRegistry([createTaskTool]);
    expect(reg.unregister('create_task')).toBe(true);
    expect(reg.has('create_task')).toBe(false);
  });
});
