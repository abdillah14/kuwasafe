// @vitest-environment jsdom
import { createContext, createElement, useContext, useState, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureMocking } from '@kuwasafe/mocking';
import {
  act,
  cleanup,
  composeProviders,
  mockComponent,
  renderHookWithProviders,
  renderWithProviders,
  screen,
} from '../src/testing';

beforeAll(() => configureMocking(vi));
afterEach(() => cleanup());

const ThemeContext = createContext('light');
const UserContext = createContext('anonymous');

function ThemeProvider({ children, value = 'dark' }: { children?: ReactNode; value?: string }) {
  return createElement(ThemeContext.Provider, { value }, children);
}
function UserProvider({ children }: { children?: ReactNode }) {
  return createElement(UserContext.Provider, { value: 'ada' }, children);
}

function Greeting() {
  return createElement('p', null, `${useContext(UserContext)} / ${useContext(ThemeContext)}`);
}

function Counter() {
  const [count, setCount] = useState(0);
  return createElement('button', { onClick: () => setCount((c) => c + 1) }, `count: ${count}`);
}

describe('renderWithProviders', () => {
  it('wraps the UI in providers, outermost first', () => {
    renderWithProviders(createElement(Greeting), { providers: [UserProvider, ThemeProvider] });
    expect(screen.getByText('ada / dark')).toBeTruthy();
  });

  it('accepts [Provider, props] entries', () => {
    renderWithProviders(createElement(Greeting), {
      providers: [[ThemeProvider, { value: 'solarized' }]],
    });
    expect(screen.getByText('anonymous / solarized')).toBeTruthy();
  });

  it('works without providers and returns a user-event instance', async () => {
    const { user } = renderWithProviders(createElement(Counter));
    await user.click(screen.getByRole('button'));
    expect(screen.getByText('count: 1')).toBeTruthy();
  });
});

describe('renderHookWithProviders', () => {
  it('provides context to hooks', () => {
    const { result } = renderHookWithProviders(() => useContext(UserContext), {
      providers: [UserProvider],
    });
    expect(result.current).toBe('ada');
  });

  it('works without providers', () => {
    const { result } = renderHookWithProviders(() => {
      const [n, setN] = useState(1);
      return { n, setN };
    });
    act(() => result.current.setN(5));
    expect(result.current.n).toBe(5);
  });
});

describe('composeProviders / mockComponent', () => {
  it('composeProviders has a display name', () => {
    expect(composeProviders(UserProvider).displayName).toBe('ComposedProviders');
  });

  it('mockComponent renders a test id with children and records props', () => {
    const Chart = mockComponent<{ title: string }>('Chart');
    renderWithProviders(
      createElement(Chart, { title: 'Sales' }, createElement('span', null, 'inner')),
    );
    expect(screen.getByTestId('mock-Chart').textContent).toBe('inner');
    expect(Chart.props).toEqual([{ title: 'Sales', children: expect.anything() }]);
    expect(Chart.displayName).toBe('Mock(Chart)');
  });
});
