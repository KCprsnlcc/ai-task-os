import { describe, it, expect } from 'vitest';
import { Validator } from '../validator/validator';
import { ToolRegistry } from '../registry/tool-registry';
import { DefaultPermissionManager, defaultPolicy } from '../permissions/permission-manager';
import { allTools } from '../tools';

function makeValidator() {
  const reg = new ToolRegistry(allTools);
  return new Validator(reg, new DefaultPermissionManager({ ...defaultPolicy, allowDestructive: true }));
}

describe('Validator', () => {
  it('validates a correct create_task call', () => {
    const v = makeValidator();
    const res = v.validate('create_task', { title: 'Write tests' });
    expect(res.ok).toBe(true);
  });

  it('rejects missing required fields', () => {
    const v = makeValidator();
    const res = v.validate('create_task', {});
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.length).toBeGreaterThan(0);
  });

  it('rejects unknown tool', () => {
    const v = makeValidator();
    const res = v.validate('nope', {});
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0]).toContain('Unknown tool');
  });

  it('flags destructive delete for confirmation when policy disallows', () => {
    const reg = new ToolRegistry(allTools);
    const v = new Validator(reg, new DefaultPermissionManager({ ...defaultPolicy, allowDestructive: false }));
    const res = v.validate('delete_task', { id: 'abc' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.requiresConfirmation).toBe(true);
  });

  it('detects duplicate calls within a turn', () => {
    const v = makeValidator();
    const recent = new Set<string>();
    const args = { title: 'X' };
    expect(v.validate('create_task', args, recent).ok).toBe(true);
    recent.add('create_task:' + JSON.stringify(args));
    const dup = v.validate('create_task', args, recent);
    expect(dup.ok).toBe(false);
  });
});
