/**
 * Runner-neutral access to the test runner's mocking API (`vi` for Vitest, `jest` for Jest).
 * Nothing here imports a test runner, so the helpers work with whichever one the project uses.
 */

export interface MockFunction {
  (...args: any[]): any;
  mock: { calls: any[][]; results?: unknown[] };
  mockReturnValue(value: unknown): this;
  mockReturnValueOnce(value: unknown): this;
  mockResolvedValue(value: unknown): this;
  mockResolvedValueOnce(value: unknown): this;
  mockRejectedValue(value: unknown): this;
  mockImplementation(implementation: (...args: any[]) => any): this;
  mockClear(): this;
  mockReset(): this;
}

/** The subset of `vi` / `jest` that kuwasafe uses. */
export interface RunnerApi {
  fn(implementation?: (...args: any[]) => any): MockFunction;
  useFakeTimers(options?: Record<string, unknown>): unknown;
  useRealTimers(): unknown;
  advanceTimersByTime(ms: number): unknown;
  runAllTimers(): unknown;
  runOnlyPendingTimers(): unknown;
  setSystemTime(time: number | Date): unknown;
  getRealSystemTime?(): number;
}

let configured: RunnerApi | undefined;

/**
 * Registers the runner API explicitly. Needed only when the runner's globals are disabled:
 *
 * ```ts
 * import { vi } from 'vitest';
 * import { configureMocking } from 'kuwasafe-js/mocking';
 * configureMocking(vi);
 * ```
 */
export function configureMocking(api: unknown): void {
  configured = api as RunnerApi;
}

export function resetMockingConfiguration(): void {
  configured = undefined;
}

/** Finds the runner API: explicit configuration first, then the `vi` / `jest` globals. */
export function getRunnerApi(): RunnerApi {
  if (configured) return configured;
  const globals = globalThis as { vi?: RunnerApi; jest?: RunnerApi };
  const found = globals.vi ?? globals.jest;
  if (!found) {
    throw new Error(
      'kuwasafe mocking could not find the test runner API. Enable `globals: true` in your Vitest config, ' +
        'or call configureMocking(vi) (Vitest) / configureMocking(jest) (Jest, which does not expose `jest` as a global) ' +
        'from "kuwasafe-js/mocking" in a test or setup file.',
    );
  }
  return found;
}

/** Creates a spy using the active runner (or the explicitly supplied factory). */
export function createFn(factory?: () => MockFunction): MockFunction {
  return factory ? factory() : getRunnerApi().fn();
}
