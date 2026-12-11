import type {
  AdapterContext,
  AdapterDetection,
  ClassInfo,
  DependencySpec,
  ExportedSymbol,
  FrameworkAdapter,
  FunctionInfo,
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
  lang,
  localNameFor,
  mergeImports,
  runnerDependencies,
  sampleArguments,
  sampleContext,
  sampleForType,
  spyNamespace,
  spyNs,
  testExt,
} from '@kuwasafe/generator/plan';

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const dep = project.dependencies.get('express');
  const evidence: string[] = [];
  let confidence = 0;
  if (dep) {
    confidence += 0.7;
    evidence.push(`express ${dep.installedVersion ?? dep.range}`);
  }
  if (project.hasDependency('@types/express')) {
    confidence += 0.1;
    evidence.push('@types/express dependency');
  }
  if (dep) {
    const samples = await project.sampleSources(60);
    if (
      samples.some((s) =>
        /\bexpress\s*\(\s*\)|express\.Router\s*\(|from\s+['"]express['"]|require\(['"]express['"]\)/.test(
          s.content,
        ),
      )
    ) {
      confidence += 0.2;
      evidence.push('source creates an Express app or router');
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
  const deps: DependencySpec[] = [
    ...runnerDependencies(ctx),
    {
      name: 'supertest',
      range: v.supertest,
      reason: 'HTTP assertions against an Express app without opening a port',
    },
  ];
  if (ctx.language === 'ts')
    deps.push({
      name: '@types/supertest',
      range: v['@types/supertest'],
      reason: 'supertest type definitions',
    });
  return deps;
}

function runnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return { environment: 'node', globals: true, plugins: [], setupFiles: ctx.config.setupFiles };
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const spy = spyNs(ctx.runner);
  const ts = ctx.language === 'ts';
  const body = `
// The app is defined inline so this example is self-contained. In a real project, import it from your sources.
function requireApiKey(req${lang(ctx, ': Request')}, res${lang(ctx, ': Response')}, next${lang(ctx, ': NextFunction')})${lang(ctx, ': void')} {
  if (req.get('x-api-key') !== 'secret') {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.get('/health', (_req${lang(ctx, ': Request')}, res${lang(ctx, ': Response')}) => {
    res.json({ status: 'ok' });
  });
  app.post('/echo', requireApiKey, (req${lang(ctx, ': Request')}, res${lang(ctx, ': Response')}) => {
    res.status(201).json({ received: req.body });
  });
  return app;
}

describe('kuwasafe example (Express)', () => {
  describe('HTTP routes with supertest', () => {
    it('GET /health returns the service status', async () => {
      const response = await request(createApp()).get('/health');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    });

    it('POST /echo rejects requests without an API key', async () => {
      const response = await request(createApp()).post('/echo').send({ name: 'Ada' });
      expect(response.status).toBe(401);
    });

    it('POST /echo echoes the body for authorised requests', async () => {
      const response = await request(createApp()).post('/echo').set('x-api-key', 'secret').send({ name: 'Ada' });
      expect(response.status).toBe(201);
      expect(response.body).toEqual({ received: { name: 'Ada' } });
    });
  });

  describe('middleware with mocked request/response', () => {
    it('responds 401 and does not continue without an API key', () => {
      const req = createMockRequest();
      const res = createMockResponse();
      const next = ${spy}.fn();
      requireApiKey(req${ts ? ' as never' : ''}, res${ts ? ' as never' : ''}, next);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });

    it('calls next() with a valid API key', () => {
      const req = createMockRequest({ headers: { 'x-api-key': 'secret' } });
      const res = createMockResponse();
      const next = ${spy}.fn();
      requireApiKey(req${ts ? ' as never' : ''}, res${ts ? ' as never' : ''}, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.isEnded()).toBe(false);
    });
  });
});
`;
  return [
    {
      path: `tests/example.test.${testExt(ctx)}`,
      purpose:
        'Runnable example: routes with supertest and middleware with mocked request/response',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          { from: 'express', default: 'express' },
          ...(ts
            ? [{ from: 'express', named: ['type NextFunction', 'type Request', 'type Response'] }]
            : []),
          { from: 'supertest', default: 'request' },
          { from: 'kuwasafe-js/express', named: ['createMockRequest', 'createMockResponse'] },
        ],
        vitestNames: ['describe', 'it', 'expect', 'vi'],
        body,
      }),
    },
  ];
}

type HandlerKind = 'handler' | 'middleware' | 'error';

const REQ = /^(?:req|request)$/;
const RES = /^(?:res|response)$/;

/** Classifies a function by its Express signature: `(req, res)`, `(req, res, next)` or `(err, req, res, next)`. */
export function handlerKindOf(info: FunctionInfo): HandlerKind | undefined {
  const names = info.params.map((p) => p.name.replace(/^_/, ''));
  const types = info.params.map((p) => p.type ?? '');
  if (
    names.length === 4 &&
    /^(?:err|error)$/.test(names[0] ?? '') &&
    REQ.test(names[1] ?? '') &&
    RES.test(names[2] ?? '') &&
    /^next$/.test(names[3] ?? '')
  )
    return 'error';
  const reqLike = REQ.test(names[0] ?? '') || /(?:^|\.)Request\b/.test(types[0] ?? '');
  const resLike = RES.test(names[1] ?? '') || /(?:^|\.)Response\b/.test(types[1] ?? '');
  if (!reqLike || !resLike) return undefined;
  if (names.length === 2) return 'handler';
  if (names.length === 3 && (/^next$/.test(names[2] ?? '') || /NextFunction/.test(types[2] ?? '')))
    return 'middleware';
  return undefined;
}

const SECTIONS = new Set(['body', 'params', 'query', 'headers', 'cookies']);

/** Builds the `createMockRequest({...})` argument from the properties the handler reads off `req`. */
function mockRequestInit(
  info: FunctionInfo,
  requestName: string,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): string {
  const sections = new Map<string, Map<string, string>>();
  let index = 0;
  for (const read of info.propertyReads) {
    if (read.param !== requestName) continue;
    const [section, key] = read.path;
    if (!section || !key || !SECTIONS.has(section)) continue;
    const bucket = sections.get(section) ?? new Map<string, string>();
    if (!bucket.has(key)) {
      const sample =
        sampleForType(undefined, key, index++, sampleContext(module, ctx)) ?? "'sample'";
      bucket.set(
        key,
        section === 'params' || section === 'headers' || section === 'cookies'
          ? `String(${sample})`
          : sample,
      );
    }
    sections.set(section, bucket);
  }
  if (sections.size === 0) return '';
  const entries = [...sections].map(([section, keys]) => {
    const inner = [...keys]
      .map(([key, value]) => `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`}: ${value}`)
      .join(', ');
    return `${section}: { ${inner} }`;
  });
  return `{ ${entries.join(', ')} }`;
}

function handlerCase(
  label: string,
  callee: string,
  info: FunctionInfo,
  kind: HandlerKind,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestCase[] {
  const ts = ctx.language === 'ts';
  const cast = ts ? ' as never' : '';
  const requestIndex = kind === 'error' ? 1 : 0;
  const requestName = info.params[requestIndex]?.name ?? 'req';
  const init = mockRequestInit(info, requestName, module, ctx);
  const spy = spyNamespace(ctx);
  const setup = [
    `const req = createMockRequest(${init});`,
    'const res = createMockResponse();',
    ...(kind === 'handler' ? [] : [`const next = ${spy}.fn();`]),
  ];

  if (kind === 'handler') {
    return [
      {
        title: `${label} sends a response`,
        isAsync: true,
        body: [
          ...setup,
          `await ${callee}(req${cast}, res${cast});`,
          'expect(res.isEnded()).toBe(true);',
        ],
        review: init
          ? 'The request was populated from the properties the handler reads; confirm the values are valid.'
          : 'Provide the request body/params this handler needs, then assert the status and payload.',
      },
      {
        title: `${label} responds with the expected payload`,
        todo: true,
        review: 'Assert res.status / res.json arguments for the success path and each error path.',
      },
    ];
  }
  if (kind === 'middleware') {
    return [
      {
        title: `${label} continues the chain or ends the response`,
        isAsync: true,
        body: [
          ...setup,
          `await ${callee}(req${cast}, res${cast}, next);`,
          'expect(next.mock.calls.length > 0 || res.isEnded()).toBe(true);',
        ],
        review:
          'A middleware must either call next() or respond. Split into explicit "valid request" and "invalid request" tests.',
      },
      {
        title: `${label} calls next() for a valid request`,
        todo: true,
        review:
          'Build a request that satisfies the middleware and assert next() was called without an error.',
      },
      {
        title: `${label} rejects an invalid request`,
        todo: true,
        review: 'Build an invalid request and assert the status code / payload (or next(error)).',
      },
    ];
  }
  return [
    {
      title: `${label} handles an error`,
      isAsync: true,
      body: [
        ...setup,
        `await ${callee}(new Error('boom')${cast}, req${cast}, res${cast}, next);`,
        'expect(next.mock.calls.length > 0 || res.isEnded()).toBe(true);',
      ],
      review: 'Assert the status code and body your error handler produces for each error type.',
    },
  ];
}

const ROUTE_PATTERN =
  /\b(?:app|router|[A-Za-z_$][\w$]*Router)\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g;

interface RouteInfo {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
}

/** Finds `app.get('/path', ...)` style route registrations in the source text. */
export function extractRoutes(source: string): RouteInfo[] {
  const routes: RouteInfo[] = [];
  for (const match of source.matchAll(ROUTE_PATTERN)) {
    const path = match[3] as string;
    if (!path.startsWith('/') || path.includes('${')) continue;
    routes.push({ method: match[1] as RouteInfo['method'], path });
  }
  return routes;
}

function concretePath(path: string): string {
  return path.replace(/:([A-Za-z_]\w*)\??/g, '1').replace(/\*/g, 'x');
}

type VariableSymbol = Extract<ExportedSymbol, { kind: 'variable' }>;

function appKindOf(symbol: VariableSymbol): 'app' | 'router' | undefined {
  const text = symbol.valueText ?? '';
  if (/\bexpress\s*\(\s*\)/.test(text)) return 'app';
  if (/\bRouter\s*\(/.test(text)) return 'router';
  return undefined;
}

function appFactoryOf(symbol: Extract<ExportedSymbol, { kind: 'function' }>): boolean {
  return (
    /^(?:create|build|make)\w*(?:App|Server)$/.test(symbol.info.name) &&
    symbol.info.params.every((p) => p.optional || p.defaultText !== undefined)
  );
}

function httpSuite(
  title: string,
  appExpression: string,
  routes: RouteInfo[],
  kind: 'app' | 'router',
): TestSuite {
  const cases: TestCase[] = [];
  const seen = new Set<string>();
  for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const concrete = concretePath(route.path);
    const send = route.method === 'get' || route.method === 'delete' ? '' : '.send({})';
    cases.push({
      title: `${route.method.toUpperCase()} ${route.path} responds without a server error`,
      isAsync: true,
      body: [
        `const response = await request(app).${route.method}('${concrete}')${send};`,
        'expect(response.status).toBeLessThan(500);',
      ],
      review:
        'Smoke test: it proves the route is mounted and does not crash. If it fails with 5xx, mock the data layer the handler uses.',
    });
    cases.push({
      title: `${route.method.toUpperCase()} ${route.path} returns the expected payload`,
      todo: true,
      review: 'Send realistic input and assert status code and body.',
    });
  }
  return {
    title,
    declarations:
      kind === 'router'
        ? ['const app = express();', 'app.use(express.json());', `app.use(${appExpression});`]
        : [`const app = ${appExpression};`],
    cases,
  };
}

export function planExpressModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestPlan | undefined {
  const suites: TestSuite[] = [];
  const imports: ImportSpec[] = [];
  const notes: string[] = [];
  const mockImports: string[] = [];
  const routes = extractRoutes(module.source);
  let usesSupertest = false;
  let usesExpress = false;

  for (const symbol of module.exports) {
    const local = localNameFor(symbol, module);
    if (symbol.kind === 'variable') {
      const kind = appKindOf(symbol);
      if (!kind) continue;
      if (routes.length === 0) {
        notes.push(
          `${symbol.name} registers no routes with literal paths; add route tests by hand.`,
        );
        continue;
      }
      suites.push(httpSuite(symbol.name, local, routes, kind));
      imports.push(importForSymbol(symbol, module, ctx));
      usesSupertest = true;
      usesExpress ||= kind === 'router';
    } else if (symbol.kind === 'function') {
      if (appFactoryOf(symbol) && routes.length > 0) {
        suites.push(httpSuite(symbol.info.name, `${local}()`, routes, 'app'));
        imports.push(importForSymbol(symbol, module, ctx));
        usesSupertest = true;
        continue;
      }
      const kind = handlerKindOf(symbol.info);
      if (kind) {
        suites.push({
          title: symbol.info.name,
          cases: handlerCase(`${symbol.info.name}()`, local, symbol.info, kind, module, ctx),
        });
        imports.push(importForSymbol(symbol, module, ctx));
        mockImports.push('createMockRequest', 'createMockResponse');
      } else if (!symbol.info.usesJsx) {
        suites.push(buildFunctionSuite(symbol, module, ctx));
        imports.push(importForSymbol(symbol, module, ctx));
      }
    } else if (symbol.kind === 'class') {
      const suite = classSuite(symbol.info, local, module, ctx);
      if (!suite) continue;
      suites.push(suite.suite);
      imports.push(importForSymbol(symbol, module, ctx));
      if (suite.usesMocks) mockImports.push('createMockRequest', 'createMockResponse');
    }
  }
  if (suites.length === 0) return undefined;
  if (usesSupertest) imports.push({ from: 'supertest', default: 'request' });
  if (usesExpress) imports.push({ from: 'express', default: 'express' });
  if (mockImports.length > 0)
    imports.push({ from: 'kuwasafe-js/express', named: [...new Set(mockImports)] });
  if (
    module.imports.some((i) =>
      /^(?:mongoose|pg|mysql2?|sequelize|typeorm|prisma|@prisma\/client|knex|redis|ioredis|mongodb)$/.test(
        i.from,
      ),
    )
  ) {
    notes.push(
      'This module talks to a database or cache. Mock that client (createAutoMock) before asserting behaviour.',
    );
  }
  return { imports: mergeImports(imports), preamble: [], suites, notes, adapterId: 'express' };
}

function classSuite(
  cls: ClassInfo,
  local: string,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): { suite: TestSuite; usesMocks: boolean } | undefined {
  const handlers = cls.methods
    .filter((m) => m.visibility === 'public' && m.kind === 'method')
    .map((m) => ({ method: m, kind: handlerKindOf(m) }));
  if (!handlers.some((h) => h.kind)) return undefined;
  const ctor = sampleArguments(cls.constructorParams, sampleContext(module, ctx));
  const cases: TestCase[] = [];
  let usesMocks = false;
  if (!ctor.complete) {
    cases.push({
      title: `can be constructed (${ctor.unresolved.join(', ')})`,
      todo: true,
      review: `Provide fakes for the constructor dependencies: ${ctor.unresolved.join(', ')}.`,
    });
    return { suite: { title: cls.name, cases }, usesMocks };
  }
  const construct = `new ${local}(${ctor.args.join(', ')})`;
  const handlerCases = handlers.flatMap(({ method, kind }) => {
    if (!kind) return [];
    usesMocks = true;
    const label = `${cls.name}#${method.name}()`;
    return handlerCase(
      label,
      `controller.${method.name}.bind(controller)`,
      method,
      kind,
      module,
      ctx,
    );
  });
  return {
    suite: {
      title: cls.name,
      declarations: [`const controller = ${construct};`],
      cases: [
        { title: 'can be constructed', body: [`expect(controller).toBeInstanceOf(${local});`] },
        ...handlerCases,
      ],
    },
    usesMocks,
  };
}

export const expressAdapter: FrameworkAdapter = {
  id: 'express',
  displayName: 'Express',
  priority: 50,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest', 'jest'],
  defaultEnvironment: 'node',
  limitations: [
    'Route tests are discovered from literal paths such as app.get("/users", ...); dynamically registered routes are not detected.',
    'Router tests mount the router at "/". Prefixes added where the router is mounted are not known to the generator.',
    'Generated route tests are smoke tests (status < 500); asserting payloads requires domain knowledge and is left as todo items.',
  ],
  detect,
  dependencies,
  runnerConfig,
  scaffold,
  generator: { plan: planExpressModule },
};
