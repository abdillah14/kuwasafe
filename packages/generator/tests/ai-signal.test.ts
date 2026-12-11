import { describe, expect, it } from 'vitest';
import { anySignal } from '../src/ai.js';

describe('anySignal (AbortSignal.any replacement for Node.js 18)', () => {
  it('aborts when the first signal aborts and keeps its reason', () => {
    const a = new AbortController();
    const b = new AbortController();
    const combined = anySignal([a.signal, b.signal]);
    expect(combined.aborted).toBe(false);
    a.abort(new Error('stop'));
    expect(combined.aborted).toBe(true);
    expect((combined.reason as Error).message).toBe('stop');
  });

  it('aborts when any later signal aborts', () => {
    const a = new AbortController();
    const b = new AbortController();
    const combined = anySignal([a.signal, b.signal]);
    b.abort();
    expect(combined.aborted).toBe(true);
  });

  it('is already aborted when an input signal is', () => {
    const a = new AbortController();
    a.abort();
    expect(anySignal([new AbortController().signal, a.signal]).aborted).toBe(true);
  });

  it('works with timeout signals', async () => {
    const combined = anySignal([new AbortController().signal, AbortSignal.timeout(10)]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(combined.aborted).toBe(true);
  });
});
