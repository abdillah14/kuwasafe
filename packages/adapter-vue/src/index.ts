import type {
  AdapterContext,
  AdapterDetection,
  DependencySpec,
  FrameworkAdapter,
  GenerationContext,
  ImportSpec,
  ModuleAnalysis,
  ProjectSnapshot,
  RunnerConfigSpec,
  ScaffoldFile,
  TestCase,
  TestPlan,
  TestSuite,
} from '@kuwasafe/core';
import { recommendedVersionsFor } from '@kuwasafe/core';
import {
  buildFunctionSuite,
  exampleFile,
  importForSymbol,
  localNameFor,
  mergeImports,
  runnerDependencies,
  sampleArguments,
  sampleContext,
  sampleForType,
  testExt,
} from '@kuwasafe/generator/plan';

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const dep = project.dependencies.get('vue');
  const evidence: string[] = [];
  let confidence = 0;
  if (dep) {
    confidence += 0.7;
    evidence.push(`vue ${dep.installedVersion ?? dep.range} (${dep.sections.join(', ')})`);
  }
  const sfc = project.sourceFiles.filter((f) => f.endsWith('.vue')).length;
  if (sfc > 0) {
    confidence += 0.25;
    evidence.push(`${sfc} single-file component(s) (.vue)`);
  }
  for (const name of [
    '@vitejs/plugin-vue',
    '@vue/compiler-sfc',
    'vue-router',
    'pinia',
    '@vue/test-utils',
  ]) {
    if (project.hasDependency(name)) {
      confidence += 0.03;
      evidence.push(`${name} dependency`);
    }
  }
  if (confidence === 0) return undefined;
  const result: AdapterDetection = { confidence: Math.min(confidence, 1), evidence };
  const version = dep?.installedVersion ?? dep?.range;
  if (version) result.version = version;
  return result;
}

function dependencies(ctx: AdapterContext): DependencySpec[] {
  const v = recommendedVersionsFor();
  return [
    ...runnerDependencies(ctx),
    {
      name: '@vitejs/plugin-vue',
      range: v['@vitejs/plugin-vue'],
      reason: 'compiles .vue files for Vite/Vitest',
      runner: 'vitest',
    },
    {
      name: '@vue/test-utils',
      range: v['@vue/test-utils'],
      reason: 'mounting and interacting with components',
    },
  ];
}

function runnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return {
    environment: ctx.environment,
    globals: true,
    plugins: [{ importName: 'vue', from: '@vitejs/plugin-vue', call: 'vue()' }],
    setupFiles: [`tests/setup.${testExt(ctx)}`, ...ctx.config.setupFiles],
  };
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const ext = testExt(ctx);
  const files: ScaffoldFile[] = [
    {
      path: `tests/setup.${ext}`,
      purpose: 'Unmounts components after each test and configures kuwasafe mocking',
      kind: 'setup',
      content: `import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, vi } from 'vitest';
import { configureMocking } from 'kuwasafe-js/mocking';

configureMocking(vi);
enableAutoUnmount(afterEach);
`,
    },
  ];

  const body = `
// The component and composable are defined inline so this example is self-contained.
// Real projects import single-file components: import Counter from '../src/Counter.vue'.
const Counter = defineComponent({
  props: { initial: { type: Number, default: 0 } },
  emits: ['change'],
  setup(props, { emit, slots }) {
    const count = ref(props.initial);
    const increment = () => {
      count.value += 1;
      emit('change', count.value);
    };
    return () =>
      h('section', { 'aria-label': 'counter' }, [
        h('p', { role: 'status' }, \`Count: \${count.value}\`),
        h('button', { type: 'button', onClick: increment }, 'Increment'),
        slots.default?.(),
      ]);
  },
});

function useCounter(start = 0) {
  const count = ref(start);
  const double = computed(() => count.value * 2);
  const mounted = ref(false);
  onMounted(() => {
    mounted.value = true;
  });
  return { count, double, mounted, increment: () => (count.value += 1) };
}

describe('kuwasafe example (Vue)', () => {
  it('renders props', () => {
    const wrapper = mount(Counter, { props: { initial: 5 } });
    expect(wrapper.get('[role="status"]').text()).toBe('Count: 5');
    expect(wrapper.props('initial')).toBe(5);
  });

  it('emits events when the user interacts', async () => {
    const wrapper = mount(Counter);
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('[role="status"]').text()).toBe('Count: 1');
    expect(wrapper.emitted('change')).toEqual([[1]]);
  });

  it('renders slots', () => {
    const wrapper = mount(Counter, { slots: { default: () => h('em', 'from the slot') } });
    expect(wrapper.html()).toContain('from the slot');
  });

  it('tests composables including lifecycle hooks', async () => {
    const [counter, app] = withSetup(() => useCounter(2));
    expect(counter.double.value).toBe(4);
    counter.increment();
    expect(counter.double.value).toBe(6);
    expect(counter.mounted.value).toBe(true);
    app.unmount();
  });
});
`;
  files.push({
    path: `tests/example.test.${ext}`,
    purpose: 'Runnable example: props, events, slots and composables with lifecycle hooks',
    kind: 'example',
    content: exampleFile({
      ctx,
      imports: [
        { from: '@vue/test-utils', named: ['mount'] },
        { from: 'vue', named: ['computed', 'defineComponent', 'h', 'onMounted', 'ref'] },
        { from: 'kuwasafe-js/vue', named: ['withSetup'] },
      ],
      vitestNames: ['describe', 'it', 'expect'],
      body,
    }),
  });

  if (ctx.project.hasDependency('vue-router')) {
    files.push({
      path: `tests/example-router.test.${ext}`,
      purpose: 'Runnable example: testing navigation with an in-memory Vue Router',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          { from: '@vue/test-utils', named: ['flushPromises', 'mount'] },
          { from: 'vue', named: ['defineComponent', 'h'] },
          { from: 'vue-router', named: ['RouterView'] },
          { from: 'kuwasafe-js/vue', named: ['createTestRouter'] },
        ],
        vitestNames: ['describe', 'it', 'expect'],
        body: `
const Home = defineComponent({ render: () => h('h1', 'Home page') });
const About = defineComponent({ render: () => h('h1', 'About page') });
const App = defineComponent({ render: () => h(RouterView) });

describe('kuwasafe example (Vue Router)', () => {
  it('renders the component of the matched route and reacts to navigation', async () => {
    const router = await createTestRouter(
      [
        { path: '/', component: Home },
        { path: '/about', component: About },
      ],
      { initialRoute: '/' },
    );
    const wrapper = mount(App, { global: { plugins: [router] } });
    expect(wrapper.text()).toContain('Home page');
    await router.push('/about');
    await flushPromises();
    expect(wrapper.text()).toContain('About page');
  });
});
`,
      }),
    });
  }

  if (ctx.project.hasDependency('pinia')) {
    files.push({
      path: `tests/example-pinia.test.${ext}`,
      purpose: 'Runnable example: testing a Pinia store with an isolated Pinia instance',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          { from: 'pinia', named: ['defineStore'] },
          { from: 'vue', named: ['ref'] },
          { from: 'kuwasafe-js/vue', named: ['createTestPinia'] },
        ],
        vitestNames: ['describe', 'it', 'expect'],
        body: `
const useCounterStore = defineStore('counter', () => {
  const count = ref(0);
  function increment() {
    count.value += 1;
  }
  return { count, increment };
});

describe('kuwasafe example (Pinia)', () => {
  it('updates state through actions', async () => {
    await createTestPinia();
    const store = useCounterStore();
    expect(store.count).toBe(0);
    store.increment();
    expect(store.count).toBe(1);
  });

  it('starts every test from a fresh store', async () => {
    await createTestPinia({ initialState: { counter: { count: 10 } } });
    expect(useCounterStore().count).toBe(10);
  });
});
`,
      }),
    });
  }
  return files;
}

function sampleProp(
  prop: { name: string; type?: string },
  index: number,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): string | undefined {
  return sampleForType(prop.type, prop.name, index, sampleContext(module, ctx));
}

function vueComponentSuite(
  module: ModuleAnalysis,
  ctx: GenerationContext,
): { suite: TestSuite; imports: ImportSpec[] } | undefined {
  const vue = module.vue;
  if (!vue) return undefined;
  const local = vue.name;
  const imports: ImportSpec[] = [
    { from: ctx.importPath, default: local },
    { from: '@vue/test-utils', named: ['mount'] },
  ];
  const required: string[] = [];
  const unresolvedRequired: string[] = [];
  vue.props.forEach((prop, index) => {
    if (!prop.required) return;
    const sample = sampleProp(prop, index, module, ctx);
    if (sample === undefined) unresolvedRequired.push(prop.name);
    else required.push(`${prop.name}: ${sample}`);
  });
  const cases: TestCase[] = [];

  // Components that use a Pinia store or the router need those plugins to be installed to mount.
  const needsPinia =
    /\buse[A-Z]\w*Store\s*\(/.test(module.source) || module.imports.some((i) => i.from === 'pinia');
  const needsRouter =
    /\buse(?:Route|Router)\s*\(|<\s*(?:router-link|router-view|RouterLink|RouterView)\b/.test(
      module.source,
    );
  const plugins: string[] = [];
  if (needsPinia) {
    plugins.push('createPinia()');
    imports.push({ from: 'pinia', named: ['createPinia'] });
  }
  if (needsRouter) {
    plugins.push(
      "createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })",
    );
    imports.push({ from: 'vue-router', named: ['createRouter', 'createMemoryHistory'] });
  }
  const globalOption = plugins.length > 0 ? `global: { plugins: [${plugins.join(', ')}] }` : '';
  const mountArgs = (props: string[], extra: string[] = []): string => {
    const parts = [
      ...(props.length > 0 ? [`props: { ${props.join(', ')} }`] : []),
      ...extra,
      ...(globalOption ? [globalOption] : []),
    ];
    return parts.length > 0 ? `, { ${parts.join(', ')} }` : '';
  };
  const dependencyNote = [
    ...(needsPinia
      ? ['It uses a Pinia store: a fresh Pinia is installed; seed the state you need.']
      : []),
    ...(needsRouter
      ? ['It uses the router: an empty in-memory router is installed; add the routes you need.']
      : []),
  ].join(' ');

  if (unresolvedRequired.length === 0) {
    cases.push({
      title: 'mounts and renders markup',
      body: [
        `const wrapper = mount(${local}${mountArgs(required)});`,
        'expect(wrapper.exists()).toBe(true);',
        "expect(wrapper.html()).not.toBe('');",
      ],
      review: [
        'Sample props were derived from the prop declarations; replace them with realistic values.',
        dependencyNote,
      ]
        .filter(Boolean)
        .join(' '),
    });
    vue.props.forEach((prop, index) => {
      const sample = sampleProp(prop, index, module, ctx);
      if (sample === undefined || /\b(vi|jest)\.fn\(/.test(sample)) return;
      const others = vue.props
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => p.required && p.name !== prop.name)
        .map(({ p, i }) => `${p.name}: ${sampleProp(p, i, module, ctx) ?? 'undefined'}`);
      cases.push({
        title: `accepts the "${prop.name}" prop`,
        body: [
          `const wrapper = mount(${local}${mountArgs([...others, `${prop.name}: ${sample}`])});`,
          `expect(wrapper.props('${prop.name}')).toEqual(${sample});`,
        ],
      });
    });
    for (const slot of vue.slots) {
      const slotKey = /^[A-Za-z_$][\w$]*$/.test(slot) ? slot : `'${slot}'`;
      cases.push({
        title: `renders the "${slot}" slot`,
        body: [
          `const wrapper = mount(${local}${mountArgs(required, [`slots: { ${slotKey}: () => h('span', 'slot content') }`])});`,
          "expect(wrapper.html()).toContain('slot content');",
        ],
      });
    }
    if (vue.slots.length > 0) imports.push({ from: 'vue', named: ['h'] });
  } else {
    cases.push({
      title: `mounts with realistic props (${unresolvedRequired.join(', ')})`,
      todo: true,
      review: `Could not build sample values for required props: ${unresolvedRequired.join(', ')}.`,
    });
  }
  for (const event of vue.emits) {
    cases.push({
      title: `emits "${event}"`,
      todo: true,
      review: `Trigger the interaction that causes "${event}" and assert wrapper.emitted('${event}').`,
    });
  }
  return { suite: { title: local, cases }, imports };
}

/** Plans tests for Vue single-file components, composables and Pinia stores. */
export function planVueModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
  adapterId = 'vue',
): TestPlan | undefined {
  const suites: TestSuite[] = [];
  const imports: ImportSpec[] = [];
  const notes: string[] = [];

  if (module.language === 'vue') {
    const built = vueComponentSuite(module, ctx);
    if (built) {
      suites.push(built.suite);
      imports.push(...built.imports);
    }
    notes.push(
      'Components are mounted with @vue/test-utils. Use kuwasafe-js/vue `mountWithPlugins` when they need a router or Pinia.',
    );
    return suites.length
      ? { imports: mergeImports(imports), preamble: [], suites, notes, adapterId }
      : undefined;
  }

  const storeMatch = /defineStore\(\s*['"]([^'"]+)['"]/.exec(module.source);
  for (const symbol of module.exports) {
    if (symbol.kind !== 'function') continue;
    const local = localNameFor(symbol, module);
    if (storeMatch && /^use[A-Z0-9]/.test(symbol.info.name)) {
      suites.push({
        title: `${symbol.info.name} (Pinia store)`,
        beforeEach: ['setActivePinia(createPinia());'],
        cases: [
          {
            title: 'creates the store',
            body: [`const store = ${local}();`, `expect(store.$id).toBe('${storeMatch[1]}');`],
          },
          {
            title: 'state, getters and actions',
            todo: true,
            review: 'Call each action and assert the resulting state.',
          },
        ],
      });
      imports.push(importForSymbol(symbol, module, ctx), {
        from: 'pinia',
        named: ['createPinia', 'setActivePinia'],
      });
      continue;
    }
    if (/^use[A-Z0-9]/.test(symbol.info.name)) {
      const samples = sampleArguments(symbol.info.params, sampleContext(module, ctx));
      const cases: TestCase[] = [];
      if (samples.complete) {
        const call = `${local}(${samples.args.join(', ')})`;
        cases.push({
          title: 'runs inside a component and returns a value',
          body: [
            `const [result, app] = withSetup(() => ${call});`,
            'expect(result).toBeDefined();',
            'app.unmount();',
          ],
          review: 'Assert the refs/computed values your composable exposes.',
        });
        cases.push({
          title: 'unmounts without errors',
          body: [
            `const [, app] = withSetup(() => ${call});`,
            'expect(() => app.unmount()).not.toThrow();',
          ],
        });
      } else {
        cases.push({
          title: `with realistic arguments (${samples.unresolved.join(', ')})`,
          todo: true,
          review: 'Provide arguments (refs, getters) for the composable.',
        });
      }
      suites.push({ title: symbol.info.name, cases });
      imports.push(importForSymbol(symbol, module, ctx), {
        from: 'kuwasafe-js/vue',
        named: ['withSetup'],
      });
      continue;
    }
    suites.push(buildFunctionSuite(symbol, module, ctx));
    imports.push(importForSymbol(symbol, module, ctx));
  }
  if (suites.length === 0) return undefined;
  if (/\bonMounted\(|\bonUnmounted\(|\binject\(|\buseRouter\(|\buseRoute\(/.test(module.source)) {
    notes.push(
      'This module relies on component context (lifecycle hooks, inject or router). withSetup() provides a host component; pass `plugins`/`provide` for dependencies.',
    );
  }
  return { imports: mergeImports(imports), preamble: [], suites, notes, adapterId };
}

export const vueAdapter: FrameworkAdapter = {
  id: 'vue',
  displayName: 'Vue.js',
  priority: 60,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest'],
  defaultEnvironment: 'jsdom',
  limitations: [
    'Targets Vue 3 single-file components with Vitest and @vitejs/plugin-vue. Vue 2 and Nuxt-specific features are not supported.',
    'Generated component tests verify mounting, props and slots; emitted events are listed as todo items because the triggering interaction cannot be inferred.',
  ],
  detect,
  dependencies,
  runnerConfig,
  scaffold,
  generator: { plan: (module, ctx) => planVueModule(module, ctx) },
};
