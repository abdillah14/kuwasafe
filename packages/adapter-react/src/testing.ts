import {
  render,
  renderHook,
  type RenderHookOptions,
  type RenderHookResult,
  type RenderOptions,
  type RenderResult,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ComponentType, type ReactElement, type ReactNode } from 'react';

// Explicit names (not `export *`): a star re-export of an external CommonJS package is lost when bundled.
export {
  act,
  cleanup,
  configure,
  fireEvent,
  getConfig,
  prettyDOM,
  render,
  renderHook,
  screen,
  waitFor,
  waitForElementToBeRemoved,
  within,
} from '@testing-library/react';
export type { RenderHookOptions, RenderHookResult, RenderOptions, RenderResult };
export { userEvent };
export { createFn as createMockFn } from '@kuwasafe/mocking';

/** A provider component, optionally with props: `Provider` or `[Provider, { value }]`. */
export type ProviderEntry =
  ComponentType<{ children?: ReactNode }> | [ComponentType<any>, Record<string, unknown>];

/** Nests providers so that the first entry is the outermost one. */
export function composeProviders(
  ...providers: ProviderEntry[]
): ComponentType<{ children?: ReactNode }> {
  const Composed = ({ children }: { children?: ReactNode }): ReactElement => {
    let tree: ReactNode = children;
    for (const entry of [...providers].reverse()) {
      const [Provider, props] = Array.isArray(entry) ? entry : [entry, {}];
      tree = createElement(Provider, props, tree);
    }
    return createElement('div', { style: { display: 'contents' } }, tree);
  };
  Composed.displayName = 'ComposedProviders';
  return Composed;
}

export interface RenderWithProvidersOptions extends Omit<RenderOptions, 'wrapper'> {
  providers?: ProviderEntry[];
}

export type RenderWithProvidersResult = RenderResult & { user: ReturnType<typeof userEvent.setup> };

/** `render` wrapped in your context providers, plus a ready `user` from user-event. */
export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderWithProvidersResult {
  const { providers = [], ...renderOptions } = options;
  const wrapper = providers.length > 0 ? composeProviders(...providers) : undefined;
  const result = render(ui, { ...renderOptions, ...(wrapper ? { wrapper } : {}) });
  return { ...result, user: userEvent.setup() };
}

export interface RenderHookWithProvidersOptions<Props> extends Omit<
  RenderHookOptions<Props>,
  'wrapper'
> {
  providers?: ProviderEntry[];
}

/** `renderHook` wrapped in your context providers. */
export function renderHookWithProviders<Result, Props>(
  callback: (props: Props) => Result,
  options: RenderHookWithProvidersOptions<Props> = {},
): RenderHookResult<Result, Props> {
  const { providers = [], ...hookOptions } = options;
  const wrapper = providers.length > 0 ? composeProviders(...providers) : undefined;
  return renderHook(callback, {
    ...hookOptions,
    ...(wrapper ? { wrapper } : {}),
  } as RenderHookOptions<Props>);
}

/**
 * Creates a stand-in for a child component. It renders `<div data-testid="mock-Name">` with its
 * children and records the props it received.
 *
 * ```ts
 * vi.mock('./Chart', async () => {
 *   const { mockComponent } = await import('kuwasafe-js/react');
 *   return { default: mockComponent('Chart') };
 * });
 * ```
 */
export function mockComponent<Props extends Record<string, unknown> = Record<string, unknown>>(
  name: string,
): ComponentType<Props & { children?: ReactNode }> & { props: Props[] } {
  const received: Props[] = [];
  const Mock = (props: Props & { children?: ReactNode }): ReactElement => {
    received.push(props);
    return createElement('div', { 'data-testid': `mock-${name}` }, props.children);
  };
  Mock.displayName = `Mock(${name})`;
  return Object.assign(Mock, { props: received });
}
