import { getRunnerApi } from './runner.js';

export interface EnvMock {
  /** Restores every variable to its previous value. */
  restore(): void;
}

/**
 * Sets (or with `undefined`, deletes) environment variables and returns a handle that restores
 * the previous values. Works with any runner because it only touches `process.env`.
 */
export function mockEnv(variables: Record<string, string | undefined>): EnvMock {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(variables)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  let restored = false;
  return {
    restore() {
      if (restored) return;
      restored = true;
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

/** Runs `callback` with the given environment and always restores it afterwards (also on errors). */
export async function withEnv<T>(
  variables: Record<string, string | undefined>,
  callback: () => T | Promise<T>,
): Promise<T> {
  const handle = mockEnv(variables);
  try {
    return await callback();
  } finally {
    handle.restore();
  }
}

export interface TimerControl {
  advance(ms: number): void;
  runAll(): void;
  runPending(): void;
  setTime(time: number | Date): void;
  restore(): void;
}

/** Installs fake timers (optionally pinning the clock) using the active runner. */
export function mockTimers(options: { now?: number | Date } = {}): TimerControl {
  const api = getRunnerApi();
  api.useFakeTimers();
  if (options.now !== undefined) api.setSystemTime(options.now);
  return {
    advance: (ms) => void api.advanceTimersByTime(ms),
    runAll: () => void api.runAllTimers(),
    runPending: () => void api.runOnlyPendingTimers(),
    setTime: (time) => void api.setSystemTime(time),
    restore: () => void api.useRealTimers(),
  };
}
