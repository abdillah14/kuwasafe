// @vitest-environment jsdom
import { defineComponent, h, inject, onMounted, onUnmounted, ref } from 'vue';
import { defineStore } from 'pinia';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { configureMocking } from '@kuwasafe/mocking';
import { createTestPinia, createTestRouter, mountWithPlugins, withSetup } from '../src/testing';

beforeAll(() => configureMocking(vi));

describe('withSetup', () => {
  it('runs a composable inside a real component, including lifecycle hooks', () => {
    const events: string[] = [];
    const [result, app] = withSetup(() => {
      const count = ref(0);
      onMounted(() => events.push('mounted'));
      onUnmounted(() => events.push('unmounted'));
      return { count, increment: () => count.value++ };
    });
    result.increment();
    expect(result.count.value).toBe(1);
    expect(events).toEqual(['mounted']);
    app.unmount();
    expect(events).toEqual(['mounted', 'unmounted']);
  });

  it('supports provide/inject', () => {
    const [value] = withSetup(() => inject<string>('theme'), { provide: { theme: 'dark' } });
    expect(value).toBe('dark');
  });

  it('installs plugins on the host app', () => {
    const plugin = { install: vi.fn() };
    withSetup(() => 1, { plugins: [plugin] });
    expect(plugin.install).toHaveBeenCalledOnce();
  });
});

describe('createTestRouter / mountWithPlugins', () => {
  const Home = defineComponent({ render: () => h('p', 'home') });
  const About = defineComponent({ render: () => h('p', 'about') });

  it('navigates to the initial route using memory history', async () => {
    const router = await createTestRouter(
      [
        { path: '/', component: Home },
        { path: '/about', component: About },
      ],
      { initialRoute: '/about' },
    );
    expect(router.currentRoute.value.path).toBe('/about');
  });

  it('mounts a component with the router installed', async () => {
    const router = await createTestRouter([{ path: '/', component: Home }]);
    const Page = defineComponent({
      setup() {
        return () => h('div', { id: 'page' }, h('span', 'ready'));
      },
    });
    const wrapper = mountWithPlugins(Page, { router });
    expect(wrapper.find('#page').exists()).toBe(true);
    expect(router.hasRoute('nonexistent')).toBe(false);
  });
});

describe('createTestPinia', () => {
  const useCounter = defineStore('counter', {
    state: () => ({ n: 1 }),
    actions: {
      inc() {
        this.n++;
      },
    },
  });

  it('creates a fresh active store container', async () => {
    await createTestPinia();
    const store = useCounter();
    store.inc();
    expect(store.n).toBe(2);
    await createTestPinia();
    expect(useCounter().n).toBe(1);
  });

  it('supports initial state', async () => {
    await createTestPinia({ initialState: { counter: { n: 10 } } });
    expect(useCounter().n).toBe(10);
  });

  it('explains how to enable action stubbing when @pinia/testing is missing', async () => {
    await expect(createTestPinia({ stubActions: true })).rejects.toThrow(/@pinia\/testing/);
  });

  it('can be mounted into components', async () => {
    const pinia = await createTestPinia();
    const Comp = defineComponent({ setup: () => () => h('b', String(useCounter().n)) });
    const wrapper = mountWithPlugins(Comp, { pinia });
    expect(wrapper.text()).toBe('1');
  });
});
