import type {
  AdapterContext,
  AdapterDetection,
  DependencySpec,
  FrameworkAdapter,
  FunctionInfo,
  GenerationContext,
  ModuleAnalysis,
  ParamInfo,
  ProjectSnapshot,
  RunnerConfigSpec,
  ScaffoldFile,
  TestCase,
  TestPlan,
  TestSuite,
  ImportSpec,
} from '@kuwasafe/core';
import { recommendedVersionsFor } from '@kuwasafe/core';
import {
  buildFunctionSuite,
  exampleFile,
  importForSymbol,
  lang,
  localNameFor,
  mergeImports,
  runnerDependencies,
  sampleArguments,
  sampleContext,
  sampleForType,
  testExt,
} from '@kuwasafe/generator/plan';

const HOOK_NAME = /^use[A-Z0-9]/;
const COMPONENT_NAME = /^[A-Z]/;

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const dep = project.dependencies.get('react');
  const evidence: string[] = [];
  let confidence = 0;
  if (dep) {
    confidence +=
      dep.sections.includes('dependencies') || dep.sections.includes('devDependencies') ? 0.6 : 0.5;
    evidence.push(`react ${dep.installedVersion ?? dep.range} (${dep.sections.join(', ')})`);
  }
  if (project.hasDependency('react-dom')) {
    confidence += 0.1;
    evidence.push('react-dom dependency');
  }
  if (project.hasDependency('@types/react')) {
    confidence += 0.05;
    evidence.push('@types/react dependency');
  }
  const jsx = project.sourceFiles.filter((f) => /\.(?:jsx|tsx)$/.test(f)).length;
  if (jsx > 0) {
    confidence += 0.15;
    evidence.push(`${jsx} JSX/TSX file(s)`);
  }
  if (dep || jsx > 0) {
    const samples = await project.sampleSources(60);
    if (samples.some((s) => /from\s+['"]react['"]|require\(['"]react['"]\)/.test(s.content))) {
      confidence += 0.15;
      evidence.push('source imports from "react"');
    }
  }
  if (confidence === 0) return undefined;
  const result: AdapterDetection = { confidence: Math.min(confidence, 1), evidence };
  const version = dep?.installedVersion ?? dep?.range;
  if (version) result.version = version;
  return result;
}

export function reactDependencies(ctx: AdapterContext): DependencySpec[] {
  const v = recommendedVersionsFor();
  return [
    ...runnerDependencies(ctx),
    {
      name: '@vitejs/plugin-react',
      range: v['@vitejs/plugin-react'],
      reason: 'JSX transform for Vite/Vitest',
      runner: 'vitest',
    },
    {
      name: '@testing-library/react',
      range: v['@testing-library/react'],
      reason: 'component rendering and queries',
    },
    {
      name: '@testing-library/dom',
      range: v['@testing-library/dom'],
      reason: 'peer dependency of @testing-library/react',
    },
    {
      name: '@testing-library/jest-dom',
      range: v['@testing-library/jest-dom'],
      reason: 'DOM matchers such as toBeInTheDocument',
    },
    {
      name: '@testing-library/user-event',
      range: v['@testing-library/user-event'],
      reason: 'realistic user interactions',
    },
  ];
}

export function reactRunnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return {
    environment: ctx.environment,
    globals: true,
    plugins: [{ importName: 'react', from: '@vitejs/plugin-react', call: 'react()' }],
    setupFiles: [`tests/setup.${testExt(ctx)}`, ...ctx.config.setupFiles],
  };
}

export function reactSetupFile(ctx: AdapterContext): ScaffoldFile {
  return {
    path: `tests/setup.${testExt(ctx)}`,
    purpose:
      'Registers jest-dom matchers, cleans up the DOM after each test and configures kuwasafe mocking',
    kind: 'setup',
    content: `import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { configureMocking } from 'kuwasafe-js/mocking';

configureMocking(vi);

afterEach(() => {
  cleanup();
});
`,
  };
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const ext = testExt(ctx, true);
  const props = lang(ctx, '{ initial?: number; onChange?: (value: number) => void }');
  const body = `
// Components under test are defined inline so this example is self-contained.
function Counter({ initial = 0, onChange }${lang(ctx, `: ${props}`)}) {
  const [count, setCount] = useState(initial);
  return (
    <section aria-label="counter">
      <p role="status">Count: {count}</p>
      <button
        type="button"
        onClick={() => {
          setCount(count + 1);
          onChange?.(count + 1);
        }}
      >
        Increment
      </button>
    </section>
  );
}

function useToggle(initial = false) {
  const [on, setOn] = useState(initial);
  return { on, toggle: () => setOn((value) => !value) };
}

describe('kuwasafe example (React)', () => {
  it('renders props', () => {
    render(<Counter initial={5} />);
    expect(screen.getByRole('status')).toHaveTextContent('Count: 5');
  });

  it('responds to user interaction', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Counter onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /increment/i }));
    expect(screen.getByRole('status')).toHaveTextContent('Count: 1');
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it('exposes accessible controls', () => {
    render(<Counter />);
    expect(screen.getByRole('button')).toHaveAccessibleName('Increment');
    expect(screen.getByRole('region', { name: 'counter' })).toBeInTheDocument();
  });

  it('tests hooks with renderHook', () => {
    const { result } = renderHook(() => useToggle());
    expect(result.current.on).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.on).toBe(true);
  });
});
`;
  const useStateImport: ImportSpec = { from: 'react', named: ['useState'] };
  return [
    reactSetupFile(ctx),
    {
      path: `tests/example.test.${ext}`,
      purpose: 'Runnable example: rendering, props, user events, accessibility queries and hooks',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          useStateImport,
          { from: '@testing-library/react', named: ['act', 'render', 'renderHook', 'screen'] },
          { from: '@testing-library/user-event', default: 'userEvent' },
        ],
        vitestNames: ['describe', 'it', 'expect', 'vi'],
        body,
      }),
    },
  ];
}

function isComponent(info: FunctionInfo): boolean {
  return (
    COMPONENT_NAME.test(info.name) &&
    (info.usesJsx || info.returnKind === 'jsx') &&
    !HOOK_NAME.test(info.name)
  );
}

function isHook(info: FunctionInfo): boolean {
  return HOOK_NAME.test(info.name) && !(info.usesJsx && info.returnKind === 'jsx');
}

/** Builds the props object literal for a component, or reports what is missing. */
function sampleProps(
  params: ParamInfo[],
  module: ModuleAnalysis,
  ctx: GenerationContext,
): { literal: string; complete: boolean; unresolved: string[]; callbacks: string[] } {
  const first = params[0];
  if (!first) return { literal: '{}', complete: true, unresolved: [], callbacks: [] };
  const sc = sampleContext(module, ctx);
  const callbacks: string[] = [];

  const memberSamples = (
    members: Array<{ name: string; type?: string; optional: boolean }>,
  ): { entries: string[]; unresolved: string[] } => {
    const entries: string[] = [];
    const unresolved: string[] = [];
    for (const member of members) {
      const isCallback = /^on[A-Z]/.test(member.name) || /=>/.test(member.type ?? '');
      if (isCallback) callbacks.push(member.name);
      if (member.optional && !isCallback) continue;
      if (member.optional && isCallback) {
        entries.push(`${member.name}: ${sc.fn}()`);
        continue;
      }
      const sample =
        member.name === 'children' ? "'content'" : sampleForType(member.type, member.name, 0, sc);
      if (sample === undefined) unresolved.push(member.name);
      else entries.push(`${member.name}: ${sample}`);
    }
    return { entries, unresolved };
  };

  // Typed props
  if (first.type) {
    const text = first.type.trim();
    const declared = module.types.find((t) => t.name === text);
    if (declared && declared.complete && declared.aliasText === undefined) {
      const { entries, unresolved } = memberSamples(declared.members);
      return {
        literal: entries.length ? `{ ${entries.join(', ')} }` : '{}',
        complete: unresolved.length === 0,
        unresolved,
        callbacks,
      };
    }
    const sample = sampleForType(text, first.name, 0, sc);
    if (sample !== undefined) return { literal: sample, complete: true, unresolved: [], callbacks };
    return { literal: '{}', complete: false, unresolved: [first.name], callbacks };
  }
  // Untyped destructured props (plain JavaScript): guess from names, omit the unknown
  if (first.destructured) {
    const { entries } = memberSamples(
      first.destructured
        .map((name) => ({ name, optional: false }))
        .filter((m) => m.name !== 'children'),
    );
    return {
      literal: entries.length ? `{ ${entries.join(', ')} }` : '{}',
      complete: true,
      unresolved: [],
      callbacks,
    };
  }
  return { literal: '{}', complete: true, unresolved: [], callbacks };
}

function componentSuite(
  info: FunctionInfo,
  local: string,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestSuite {
  const props = sampleProps(info.params, module, ctx);
  const cases: TestCase[] = [];
  const untyped = info.params[0] !== undefined && info.params[0].type === undefined;
  const element = (literal: string): string => `createElement(${local}, ${literal})`;

  if (props.complete) {
    cases.push({
      title: 'renders without crashing',
      body: [
        `const { container } = render(${element(props.literal)});`,
        'expect(container).not.toBeEmptyDOMElement();',
      ],
      review: [
        'Sample props were derived from the prop types; replace them with realistic values.',
        ...(untyped
          ? [
              'Props were guessed from destructured names because the component has no type information.',
            ]
          : []),
        'If this component can legitimately render nothing, relax the not.toBeEmptyDOMElement() assertion.',
      ].join('\n'),
    });
    if (/<(button|input|a|img|select|textarea)\b/.test(module.source)) {
      cases.push({
        title: 'exposes accessible names for interactive controls',
        body: [
          `render(${element(props.literal)});`,
          "for (const role of ['button', 'link', 'textbox', 'combobox', 'img']) {",
          '  for (const control of screen.queryAllByRole(role)) {',
          '    expect(control).toHaveAccessibleName();',
          '  }',
          '}',
        ],
        review:
          'Accessibility check: every button, link, text box, select and image must have an accessible name.',
      });
    }
  } else {
    cases.push({
      title: `renders with realistic props (${props.unresolved.join(', ')})`,
      todo: true,
      review: `Could not build sample values for: ${props.unresolved.join(', ')}. Provide props and assert on visible output.`,
    });
  }

  for (const callback of props.callbacks) {
    cases.push({
      title: `calls ${callback} when the user interacts with the component`,
      todo: true,
      review: `Pass a spy as ${callback}, trigger the interaction with userEvent and assert the spy was called.`,
    });
  }
  if (/useEffect\(/.test(module.source) && /(fetch\(|await )/.test(module.source)) {
    cases.push({
      title: 'shows content after asynchronous loading',
      todo: true,
      review:
        'The component loads data in an effect. Mock the request, then use `await screen.findBy...` to assert the result.',
    });
  }
  return { title: info.name, cases };
}

function hookSuite(
  info: FunctionInfo,
  local: string,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestSuite {
  const samples = sampleArguments(info.params, sampleContext(module, ctx));
  const cases: TestCase[] = [];
  if (!samples.complete) {
    cases.push({
      title: `${info.name}() with realistic arguments (${samples.unresolved.join(', ')})`,
      todo: true,
      review: `Could not build arguments for: ${samples.unresolved.join(', ')}. Pass real values (and wrap with providers if the hook uses context).`,
    });
    return { title: info.name, cases };
  }
  const call = `${local}(${samples.args.join(', ')})`;
  const assertions: Record<string, string[]> = {
    number: ["expect(typeof result.current).toBe('number');"],
    string: ["expect(typeof result.current).toBe('string');"],
    boolean: ["expect(typeof result.current).toBe('boolean');"],
    array: ['expect(Array.isArray(result.current)).toBe(true);'],
    object: [
      'expect(result.current).toEqual(expect.any(Object));',
      'expect(result.current).not.toBeNull();',
    ],
    none: ['expect(result.current).toBeUndefined();'],
    void: ['expect(result.current).toBeUndefined();'],
  };
  const known = assertions[info.returnKind];
  cases.push({
    title: known
      ? 'returns a value of the declared kind on first render'
      : 'returns a value on first render',
    body: [
      `const { result } = renderHook(() => ${call});`,
      ...(known ?? ['expect(result.current).toBeDefined();']),
    ],
    review: known
      ? 'Assert the exact initial state your hook promises.'
      : 'The return shape could not be inferred; assert the exact value.',
  });
  cases.push({
    title: 'unmounts without errors',
    body: [
      `const { unmount } = renderHook(() => ${call});`,
      'expect(() => unmount()).not.toThrow();',
    ],
  });
  return { title: info.name, cases };
}

/** Plans tests for React modules: components, hooks and any plain helper functions in the same file. */
export function planReactModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
  adapterId = 'react',
  extraPreamble: string[] = [],
  extraImports: ImportSpec[] = [],
): TestPlan | undefined {
  const suites: TestSuite[] = [];
  const imports: ImportSpec[] = [];
  let usesRender = false;
  let usesHook = false;
  let usesScreen = false;

  for (const symbol of module.exports) {
    if (symbol.kind === 'function' && isComponent(symbol.info)) {
      const suite = componentSuite(symbol.info, localNameFor(symbol, module), module, ctx);
      suites.push(suite);
      imports.push(importForSymbol(symbol, module, ctx));
      usesRender ||= suite.cases.some((c) => c.body);
      usesScreen ||= suite.cases.some((c) => c.body?.some((line) => line.includes('screen.')));
    } else if (symbol.kind === 'function' && isHook(symbol.info)) {
      const suite = hookSuite(symbol.info, localNameFor(symbol, module), module, ctx);
      suites.push(suite);
      imports.push(importForSymbol(symbol, module, ctx));
      usesHook ||= suite.cases.some((c) => c.body);
    } else if (
      symbol.kind === 'class' &&
      /(^|\.)(Pure)?Component$/.test(symbol.info.extendsName ?? '')
    ) {
      const local = localNameFor(symbol, module);
      suites.push({
        title: symbol.info.name,
        cases: [
          {
            title: 'renders without crashing',
            body: [
              `const { container } = render(createElement(${local}, {}));`,
              'expect(container).not.toBeEmptyDOMElement();',
            ],
            review: 'Class component: supply realistic props.',
          },
        ],
      });
      imports.push(importForSymbol(symbol, module, ctx));
      usesRender = true;
    } else if (symbol.kind === 'function') {
      suites.push(buildFunctionSuite(symbol, module, ctx));
      imports.push(importForSymbol(symbol, module, ctx));
    }
  }
  if (suites.length === 0) return undefined;

  const rtl: string[] = [];
  if (usesRender) rtl.push('render');
  if (usesHook) rtl.push('renderHook');
  if (usesScreen) rtl.push('screen');
  const allImports: ImportSpec[] = [...imports, ...extraImports];
  if (rtl.length > 0) allImports.push({ from: '@testing-library/react', named: rtl });
  if (usesRender) allImports.push({ from: 'react', named: ['createElement'] });

  const notes = [
    'Components are rendered with Testing Library. Wrap them with kuwasafe-js/react `renderWithProviders` if they need context providers.',
  ];
  return { imports: mergeImports(allImports), preamble: extraPreamble, suites, notes, adapterId };
}

export const reactAdapter: FrameworkAdapter = {
  id: 'react',
  displayName: 'React',
  priority: 60,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest'],
  defaultEnvironment: 'jsdom',
  limitations: [
    'Scaffolding targets Vitest with @vitejs/plugin-react. Existing Jest projects can still be run and covered, but kuwasafe does not generate Jest configuration for React.',
    'Generated component tests are render/accessibility smoke tests; interaction tests are emitted as todo items because user flows cannot be inferred from source.',
    'Verified with React 18 and React 19.',
  ],
  detect,
  dependencies: reactDependencies,
  runnerConfig: reactRunnerConfig,
  scaffold,
  generator: { plan: (module, ctx) => planReactModule(module, ctx) },
};
