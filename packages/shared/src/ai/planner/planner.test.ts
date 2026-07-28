import { describe, it, expect } from 'vitest';
import { topoSort, type PlanStep } from '../planner/planner';

describe('Planner topoSort', () => {
  it('orders steps by dependencies', () => {
    const steps: PlanStep[] = [
      { id: 'c', toolName: 'update_task', arguments: {}, dependsOn: ['a', 'b'] },
      { id: 'a', toolName: 'create_task', arguments: {} },
      { id: 'b', toolName: 'create_task', arguments: {}, dependsOn: ['a'] },
    ];
    const order = topoSort(steps);
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('c'));
  });

  it('detects cycles', () => {
    const steps: PlanStep[] = [
      { id: 'a', toolName: 'x', arguments: {}, dependsOn: ['b'] },
      { id: 'b', toolName: 'x', arguments: {}, dependsOn: ['a'] },
    ];
    expect(() => topoSort(steps)).toThrow(/cycle/);
  });

  it('throws on unknown dependency', () => {
    const steps: PlanStep[] = [{ id: 'a', toolName: 'x', arguments: {}, dependsOn: ['zzz'] }];
    expect(() => topoSort(steps)).toThrow(/unknown step/);
  });
});
