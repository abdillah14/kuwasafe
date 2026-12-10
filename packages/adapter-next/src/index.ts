import { planReactModule, reactDependencies, reactRunnerConfig } from '@kuwasafe/adapter-react';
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
import {
  buildFunctionSuite,
  exampleFile,
  importForSymbol,
  localNameFor,
  mergeImports,
  sampleArguments,
  sampleContext,
  spyNamespace,
  testExt,
} from '@kuwasafe/generator/plan';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const NEXT_CONFIG = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'];

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const dep = project.dependencies.get('next');
  const evidence: string[] = [];
  let confidence = 0;
  if (dep) {
    confidence += 0.7;
    evidence.push(`next ${dep.installedVersion ?? dep.range} (${dep.sections.join(', ')})`);
  }
  if (project.hasRootFile(...NEXT_CONFIG)) {
    confidence += 0.2;
    evidence.push('next.config.* present');
  }
  const routerDirs = project.sourceFiles.filter((f) => /^(?:src\/)?(?:app|pages)\//.test(f));
  if (routerDirs.length > 0) {
    confidence += 0.1;
    evidence.push(`${routerDirs.length} file(s) in app/ or pages/`);
  }
  if (project.rootEntries.includes('.next')) evidence.push('.next build output present');
  if (confidence === 0) return undefined;
  const result: AdapterDetection = { confidence: Math.min(confidence, 1), evidence };
  const version = dep?.installedVersion ?? dep?.range;
  if (version) result.version = version;
  return result;
}

function dependencies(ctx: AdapterContext): DependencySpec[] {
  return reactDependencies(ctx);
}

function runnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return reactRunnerConfig(ctx);
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const ext = testExt(ctx);
  const ts = ctx.language === 'ts';
  const setup: ScaffoldFile = {
    path: `tests/setup.${ext}`,
    purpose:
      'jest-dom matchers, DOM cleanup, kuwasafe mocking and a default mock of next/navigation',
    kind: 'setup',
    content: `import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { configureMocking } from 'kuwasafe-js/mocking';

configureMocking(vi);

// Components that call useRouter()/usePathname() work out of the box; assert on \`nextRouter\`.
vi.mock('next/navigation', async () => {
  const { nextNavigationMock } = await import('kuwasafe-js/next');
  return nextNavigationMock;
});

beforeEach(async () => {
  const { resetNextNavigationMock } = await import('kuwasafe-js/next');
  resetNextNavigationMock();
});

afterEach(() => {
  cleanup();
});
`,
  };

  const component = `
function SearchBox() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        router.push(\`/search?q=\${encodeURIComponent(query)}\`);
      }}
    >
      <label>
        Search
        <input value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <button type="submit">Go</button>
    </form>
  );
}

describe('kuwasafe example (Next.js client component)', () => {
  it('navigates with the mocked app router', async () => {
    const user = userEvent.setup();
    render(<SearchBox />);
    await user.type(screen.getByLabelText('Search'), 'hello world');
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(nextRouter.push).toHaveBeenCalledWith('/search?q=hello%20world');
  });
});
`;
  const handler = `
// Route handlers are plain functions of (Request) => Response, so they are unit tested without a server.
async function GET(request${ts ? ': NextRequest' : ''}) {
  const name = request.nextUrl.searchParams.get('name') ?? 'world';
  return NextResponse.json({ message: \`Hello, \${name}!\` });
}

async function POST(request${ts ? ': NextRequest' : ''}) {
  const body = await request.json();
  if (!body.title) return NextResponse.json({ error: 'title is required' }, { status: 400 });
  return NextResponse.json({ id: 1, ...body }, { status: 201 });
}

describe('kuwasafe example (Next.js route handler)', () => {
  it('reads query parameters', async () => {
    const response = await GET(new NextRequest('http://localhost/api/hello?name=Ada'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Hello, Ada!' });
  });

  it('validates the request body', async () => {
    const bad = await POST(new NextRequest('http://localhost/api/items', { method: 'POST', body: JSON.stringify({}) }));
    expect(bad.status).toBe(400);
    const good = await POST(new NextRequest('http://localhost/api/items', { method: 'POST', body: JSON.stringify({ title: 'Book' }) }));
    expect(good.status).toBe(201);
    expect(await good.json()).toEqual({ id: 1, title: 'Book' });
  });
});
`;
  const handlerFile = exampleFile({
    ctx,
    imports: [{ from: 'next/server', named: ['NextRequest', 'NextResponse'] }],
    vitestNames: ['describe', 'it', 'expect'],
    body: handler,
  });

  return [
    setup,
    {
      path: `tests/example.test.${ext === 'ts' ? 'tsx' : 'jsx'}`,
      purpose:
        'Runnable example: client component using next/navigation with the default router mock',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          { from: 'react', named: ['useState'] },
          { from: 'next/navigation', named: ['useRouter'] },
          { from: '@testing-library/react', named: ['render', 'screen'] },
          { from: '@testing-library/user-event', default: 'userEvent' },
          { from: 'kuwasafe-js/next', named: ['nextRouter'] },
        ],
        vitestNames: ['describe', 'it', 'expect'],
        body: component,
      }),
    },
    {
      path: `tests/example-route-handler.test.${ext}`,
      purpose: 'Runnable example: App Router route handler tested in the Node environment',
      kind: 'example',
      content: `/**\n * @vitest-environment node\n */\n${handlerFile}`,
    },
  ];
}

const NEXT_MODULE_MOCKS: Array<{ id: string; mock: (ns: string) => string }> = [
  {
    id: 'next/navigation',
    mock: (ns) =>
      `${ns}.mock('next/navigation', () => ({ useRouter: () => ({ push: ${ns}.fn(), replace: ${ns}.fn(), refresh: ${ns}.fn(), back: ${ns}.fn(), forward: ${ns}.fn(), prefetch: ${ns}.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useParams: () => ({}), redirect: ${ns}.fn(), notFound: ${ns}.fn() }));`,
  },
  {
    id: 'next/cache',
    mock: (ns) =>
      `${ns}.mock('next/cache', () => ({ revalidatePath: ${ns}.fn(), revalidateTag: ${ns}.fn(), unstable_cache: (fn) => fn }));`,
  },
  {
    id: 'next/headers',
    mock: (ns) =>
      `${ns}.mock('next/headers', () => ({ cookies: ${ns}.fn(async () => ({ get: ${ns}.fn(), set: ${ns}.fn(), delete: ${ns}.fn(), has: ${ns}.fn() })), headers: ${ns}.fn(async () => new Headers()) }));`,
  },
];

function nextMocksFor(module: ModuleAnalysis, ctx: GenerationContext): string[] {
  const ns = spyNamespace(ctx);
  return NEXT_MODULE_MOCKS.filter((entry) => module.imports.some((i) => i.from === entry.id)).map(
    (entry) =>
      ctx.language === 'ts' && entry.id === 'next/cache'
        ? entry.mock(ns).replace('(fn) => fn', '(fn: unknown) => fn')
        : entry.mock(ns),
  );
}

/** App Router path (`app/api/users/[id]/route.ts`) -> sample URL path and dynamic params. */
export function routeFromFilePath(relPath: string): {
  urlPath: string;
  params: Record<string, string>;
} {
  const withoutRoot = relPath
    .replace(/^(?:src\/)?app\//, '')
    .replace(/\/?route\.[cm]?[jt]sx?$/, '');
  const params: Record<string, string> = {};
  const segments = withoutRoot
    .split('/')
    .filter((segment) => segment && !/^\(.*\)$/.test(segment) && !segment.startsWith('@'))
    .map((segment) => {
      const dynamic =
        /^\[(?:\.\.\.)?(\w+)\]$/.exec(segment) ?? /^\[\[\.\.\.(\w+)\]\]$/.exec(segment);
      if (dynamic?.[1]) {
        params[dynamic[1]] = '1';
        return '1';
      }
      return segment;
    });
  return { urlPath: `/${segments.join('/')}`, params };
}

function isRouteHandlerModule(module: ModuleAnalysis): boolean {
  if (/(^|\/)app\/.*route\.[cm]?[jt]sx?$/.test(module.relPath)) return true;
  return (
    module.exports.some(
      (s) => s.kind === 'function' && (HTTP_METHODS as readonly string[]).includes(s.exportName),
    ) && module.imports.some((i) => i.from === 'next/server')
  );
}

function planRouteHandler(module: ModuleAnalysis, ctx: GenerationContext): TestPlan | undefined {
  const { urlPath, params } = routeFromFilePath(module.relPath);
  const suites: TestSuite[] = [];
  const named: string[] = [];
  const usesJsonResponse = /NextResponse\.json\(|Response\.json\(/.test(module.source);
  for (const symbol of module.exports) {
    if (
      symbol.kind !== 'function' ||
      !(HTTP_METHODS as readonly string[]).includes(symbol.exportName)
    )
      continue;
    const method = symbol.exportName;
    named.push(method);
    const hasContext = symbol.info.params.length > 1;
    const hasBody = ['POST', 'PUT', 'PATCH'].includes(method);
    const init = hasBody
      ? `, { method: '${method}', body: JSON.stringify({}), headers: { 'content-type': 'application/json' } }`
      : method === 'GET'
        ? ''
        : `, { method: '${method}' }`;
    const paramsLiteral = `{ ${Object.entries(params)
      .map(([k, v]) => `${k}: '${v}'`)
      .join(', ')} }`;
    const call = `${method}(new NextRequest('http://localhost${urlPath}'${init})${hasContext ? `, createRouteContext(${paramsLiteral})` : ''})`;
    const cases: TestCase[] = [
      {
        title: `${method} returns a valid HTTP response`,
        isAsync: true,
        body: [
          `const response = await ${call};`,
          'expect(response).toBeInstanceOf(Response);',
          'expect(response.status).toBeGreaterThanOrEqual(200);',
          'expect(response.status).toBeLessThan(600);',
          ...(usesJsonResponse && method !== 'HEAD'
            ? ['await expect(response.clone().json()).resolves.toBeDefined();']
            : []),
        ],
        review: `Sample request: ${method} ${urlPath}${hasBody ? ' with an empty JSON body' : ''}. Assert the exact status and body for real inputs.`,
      },
      {
        title: `${method} responds as designed for valid input`,
        todo: true,
        review:
          'Arrange realistic request data and mocks for data sources, then assert status, headers and body.',
      },
    ];
    suites.push({ title: `${method} ${urlPath}`, cases });
  }
  if (suites.length === 0) return undefined;
  const imports: ImportSpec[] = [
    { from: ctx.importPath, named },
    { from: 'next/server', named: ['NextRequest'] },
  ];
  if (
    suites.some((s) => s.cases.some((c) => c.body?.some((l) => l.includes('createRouteContext'))))
  ) {
    imports.push({ from: 'kuwasafe-js/next', named: ['createRouteContext'] });
  }
  return {
    imports: mergeImports(imports),
    preamble: nextMocksFor(module, ctx),
    suites,
    notes: [
      'Route handlers run in the Node environment; they are unit tested without starting Next.js (this is not an end-to-end test).',
    ],
    environment: 'node',
    adapterId: 'next',
  };
}

function planPagesApi(module: ModuleAnalysis, ctx: GenerationContext): TestPlan | undefined {
  const symbol = module.exports.find((s) => s.kind === 'function' && s.isDefault);
  if (!symbol || symbol.kind !== 'function') return undefined;
  const local = localNameFor(symbol, module);
  const route = `/${module.relPath
    .replace(/^(?:src\/)?pages\//, '')
    .replace(/\.[cm]?[jt]sx?$/, '')
    .replace(/\/index$/, '')}`;
  const method = /req\.method\s*===?\s*['"](\w+)['"]/.exec(module.source)?.[1] ?? 'GET';
  return {
    imports: mergeImports([
      importForSymbol(symbol, module, ctx),
      { from: 'kuwasafe-js/next', named: ['createMockApiRequest', 'createMockApiResponse'] },
    ]),
    preamble: nextMocksFor(module, ctx),
    suites: [
      {
        title: `${route} API handler`,
        cases: [
          {
            title: `responds to ${method} requests`,
            isAsync: true,
            body: [
              `const req = createMockApiRequest({ method: '${method}', url: '${route}' });`,
              'const res = createMockApiResponse();',
              `await ${local}(req, res);`,
              'expect(res.isEnded()).toBe(true);',
              'expect(res.statusCode).toBeGreaterThanOrEqual(200);',
              'expect(res.statusCode).toBeLessThan(600);',
            ],
            review:
              'Provide query/body/headers for realistic input and assert the exact status and payload (res.getBody()).',
          },
          {
            title: 'rejects unsupported methods',
            todo: true,
            review: 'Call the handler with another HTTP method and assert it answers 405.',
          },
        ],
      },
    ],
    notes: [
      'Pages API handlers are called directly with request/response doubles from kuwasafe-js/next.',
    ],
    environment: 'node',
    adapterId: 'next',
  };
}

function planServerComponent(module: ModuleAnalysis, ctx: GenerationContext): TestPlan | undefined {
  const asyncComponents = module.exports.filter(
    (s) =>
      s.kind === 'function' &&
      s.info.isAsync &&
      /^[A-Z]/.test(s.info.name) &&
      (s.info.usesJsx || s.info.returnKind === 'jsx'),
  );
  if (asyncComponents.length === 0) return undefined;
  const suites: TestSuite[] = [];
  const imports: ImportSpec[] = [];
  for (const symbol of asyncComponents) {
    if (symbol.kind !== 'function') continue;
    const local = localNameFor(symbol, module);
    const samples = sampleArguments(symbol.info.params, sampleContext(module, ctx));
    imports.push(importForSymbol(symbol, module, ctx));
    suites.push({
      title: `${symbol.info.name} (async Server Component)`,
      cases: samples.complete
        ? [
            {
              title: 'resolves to renderable output',
              isAsync: true,
              body: [
                `const ui = await ${local}(${samples.args.join(', ')});`,
                'const { container } = render(ui);',
                'expect(container).not.toBeEmptyDOMElement();',
              ],
              review:
                'Async Server Components are awaited and rendered as plain elements. Mock data fetching and next/headers for realistic output.',
            },
          ]
        : [
            {
              title: `resolves with realistic props (${samples.unresolved.join(', ')})`,
              todo: true,
              review: 'Provide props (e.g. params, searchParams) for the page.',
            },
          ],
    });
  }
  imports.push({ from: '@testing-library/react', named: ['render'] });
  return {
    imports: mergeImports(imports),
    preamble: nextMocksFor(module, ctx),
    suites,
    notes: ['Async Server Components are awaited, then rendered with Testing Library.'],
    adapterId: 'next',
  };
}

export function planNextModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestPlan | undefined {
  if (isRouteHandlerModule(module)) return planRouteHandler(module, ctx);
  if (/(^|\/)pages\/api\//.test(module.relPath)) return planPagesApi(module, ctx);
  const serverComponent = planServerComponent(module, ctx);
  const isServerActions = module.directives.includes('use server');
  if (serverComponent) return serverComponent;
  const preamble = nextMocksFor(module, ctx);
  const plan = planReactModule(module, ctx, 'next', preamble);
  if (plan && isServerActions) {
    plan.environment = 'node';
    plan.notes.push(
      'Server Actions are exercised as plain async functions in the Node environment; next/cache, next/headers and next/navigation are mocked.',
    );
  }
  if (!plan && isServerActions) {
    const suites = module.exports.flatMap((s) =>
      s.kind === 'function' ? [buildFunctionSuite(s, module, ctx)] : [],
    );
    if (suites.length === 0) return undefined;
    return {
      imports: mergeImports(
        module.exports
          .filter((s) => s.kind === 'function')
          .map((s) => importForSymbol(s, module, ctx)),
      ),
      preamble,
      suites,
      notes: [],
      environment: 'node',
      adapterId: 'next',
    };
  }
  return plan;
}

export const nextAdapter: FrameworkAdapter = {
  id: 'next',
  aliases: ['nextjs'],
  displayName: 'Next.js',
  priority: 90,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest'],
  defaultEnvironment: 'jsdom',
  limitations: [
    'These are unit and component tests, not end-to-end tests: routing, middleware, streaming, caching and the Next.js compiler are not exercised. Use Playwright for browser-level coverage.',
    'Async Server Components are awaited and rendered as plain elements; features that need the Next.js runtime (next/font, Image optimisation, cookies()/headers() outside mocks, Server Actions invoked through forms) must be mocked or covered end to end.',
    'Route handlers (app/**/route.ts) and pages/api handlers are called directly in the Node environment.',
  ],
  detect,
  dependencies,
  runnerConfig,
  scaffold,
  generator: { plan: planNextModule },
};
