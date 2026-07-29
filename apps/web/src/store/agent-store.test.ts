import { describe, it, expect, beforeEach } from 'vitest';
import { useAgentStore } from './agent-store';

describe('agent-store suggestions', () => {
  beforeEach(() => {
    useAgentStore.getState().reset();
  });

  it('starts with no suggestions', () => {
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('setSuggestions stores the suggestions and resets selection', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a', 'b'] });
    expect(useAgentStore.getState().suggestions).toEqual({ mode: 'single', items: ['a', 'b'] });
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('setSuggestions(null) clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a'] });
    useAgentStore.getState().setSuggestions(null);
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('toggleSuggestion adds and removes text in multi mode', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a', 'b', 'c'] });
    useAgentStore.getState().toggleSuggestion('a');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['a']);
    useAgentStore.getState().toggleSuggestion('b');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['a', 'b']);
    useAgentStore.getState().toggleSuggestion('a');
    expect(useAgentStore.getState().selectedSuggestions).toEqual(['b']);
  });

  it('clearSuggestions resets both fields', () => {
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['a'] });
    useAgentStore.getState().toggleSuggestion('a');
    useAgentStore.getState().clearSuggestions();
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('applyEvent handles suggestions event', () => {
    useAgentStore.getState().applyEvent({ type: 'suggestions', mode: 'single', items: ['x', 'y'] });
    expect(useAgentStore.getState().suggestions).toEqual({ mode: 'single', items: ['x', 'y'] });
  });

  it('reset clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    useAgentStore.getState().reset();
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });

  it('loadMessages clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    useAgentStore.getState().loadMessages([]);
    expect(useAgentStore.getState().suggestions).toBeNull();
  });

  it('finalizeAssistant clears suggestions', () => {
    useAgentStore.getState().setSuggestions({ mode: 'single', items: ['a'] });
    const id = useAgentStore.getState().beginAssistant();
    useAgentStore.getState().setSuggestions({ mode: 'multi', items: ['b'] });
    useAgentStore.getState().finalizeAssistant(id, 'final text');
    expect(useAgentStore.getState().suggestions).toBeNull();
    expect(useAgentStore.getState().selectedSuggestions).toEqual([]);
  });
});
