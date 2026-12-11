import type {
  AdapterContext,
  AdapterDetection,
  ClassInfo,
  DependencySpec,
  FrameworkAdapter,
  GenerationContext,
  ImportSpec,
  MethodInfo,
  ModuleAnalysis,
  ParamInfo,
  ProjectSnapshot,
  RunnerConfigSpec,
  ScaffoldFile,
  TestCase,
  TestPlan,
  TestSuite,
} from '@kuwasafe/core';
import { recommendedVersionsFor } from '@kuwasafe/core';
import {
  buildCallCase,
  callPlanToCase,
  buildClassSuite,
  camelCase,
  exampleFile,
  importForSymbol,
  mergeImports,
  rebaseSpecifier,
  runnerDependencies,
  sampleArguments,
  sampleContext,
  testExt,
  type SampleContext,
} from '@kuwasafe/generator/plan';

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const core = project.dependencies.get('@nestjs/core');
  const evidence: string[] = [];
  let confidence = 0;
  if (core) {
    confidence += 0.6;
    evidence.push(`@nestjs/core ${core.installedVersion ?? core.range}`);
  }
  if (project.hasDependency('@nestjs/common')) {
    confidence += 0.2;
    evidence.push('@nestjs/common dependency');
  }
  if (project.hasRootFile('nest-cli.json', '.nest-cli.json')) {
    confidence += 0.1;
    evidence.push('nest-cli.json present');
  }
  if (core || project.hasDependency('@nestjs/common')) {
    const samples = await project.sampleSources(60);
    if (samples.some((s) => /@(?:Module|Controller|Injectable)\s*\(/.test(s.content))) {
      confidence += 0.1;
      evidence.push('source uses Nest decorators');
    }
  }
  if (confidence === 0) return undefined;
  const result: AdapterDetection = { confidence: Math.min(confidence, 1), evidence };
  const version = core?.installedVersion ?? core?.range;
  if (version) result.version = version;
  return result;
}

function dependencies(ctx: AdapterContext): DependencySpec[] {
  const v = recommendedVersionsFor();
  const deps: DependencySpec[] = [
    ...runnerDependencies(ctx),
    {
      name: '@nestjs/testing',
      range: v['@nestjs/testing'],
      reason: 'Test.createTestingModule and dependency injection overrides',
    },
    { name: 'supertest', range: v.supertest, reason: 'HTTP integration tests' },
    {
      name: '@types/supertest',
      range: v['@types/supertest'],
      reason: 'supertest type definitions',
    },
  ];
  if (ctx.runner === 'vitest') {
    deps.push(
      {
        name: 'unplugin-swc',
        range: v['unplugin-swc'],
        reason:
          'emits decorator metadata, which esbuild does not (required for Nest dependency injection)',
        runner: 'vitest',
      },
      {
        name: '@swc/core',
        range: v['@swc/core'],
        reason: 'compiler used by unplugin-swc',
        runner: 'vitest',
      },
    );
  }
  return deps;
}

function runnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return {
    environment: 'node',
    globals: true,
    plugins: [
      { importName: 'swc', from: 'unplugin-swc', call: "swc.vite({ module: { type: 'es6' } })" },
    ],
    setupFiles: [`tests/setup.${testExt(ctx)}`, ...ctx.config.setupFiles],
  };
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const ext = testExt(ctx);
  const setup: ScaffoldFile = {
    path: `tests/setup.${ext}`,
    purpose: 'Loads reflect-metadata (required by Nest) and configures kuwasafe mocking',
    kind: 'setup',
    content:
      ctx.runner === 'vitest'
        ? `import 'reflect-metadata';
import { vi } from 'vitest';
import { configureMocking } from 'kuwasafe-js/mocking';

configureMocking(vi);
`
        : `import 'reflect-metadata';
`,
  };
  const body = `
// Providers are defined inline so this example is self-contained.
@Injectable()
class GreetingRepository {
  find(name: string): string | undefined {
    return name === 'Ada' ? 'Ada Lovelace' : undefined;
  }
}

@Injectable()
class GreetingService {
  constructor(private readonly repository: GreetingRepository) {}

  greet(name: string): string {
    const fullName = this.repository.find(name);
    if (!fullName) throw new NotFoundException(\`Unknown person: \${name}\`);
    return \`Hello, \${fullName}!\`;
  }
}

@Controller('greetings')
class GreetingController {
  constructor(private readonly service: GreetingService) {}

  @Get(':name')
  greet(@Param('name') name: string) {
    return { message: this.service.greet(name) };
  }
}

describe('kuwasafe example (NestJS)', () => {
  describe('service with a mocked repository', () => {
    let service: GreetingService;
    const repository = { find: ${ctx.runner === 'jest' ? 'jest' : 'vi'}.fn() };

    beforeEach(async () => {
      repository.find.mockReset();
      const moduleRef = await Test.createTestingModule({
        providers: [GreetingService, { provide: GreetingRepository, useValue: repository }],
      }).compile();
      service = moduleRef.get(GreetingService);
    });

    it('delegates to the repository', () => {
      repository.find.mockReturnValue('Ada Lovelace');
      expect(service.greet('Ada')).toBe('Hello, Ada Lovelace!');
      expect(repository.find).toHaveBeenCalledWith('Ada');
    });

    it('throws a NotFoundException for unknown people', () => {
      repository.find.mockReturnValue(undefined);
      expect(() => service.greet('Nobody')).toThrow(NotFoundException);
    });
  });

  describe('HTTP integration', () => {
    let app: INestApplication;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [GreetingController],
        providers: [GreetingService, GreetingRepository],
      }).compile();
      app = moduleRef.createNestApplication();
      await app.init();
    });

    afterAll(async () => {
      await app.close();
    });

    it('GET /greetings/:name returns the greeting', async () => {
      await request(app.getHttpServer()).get('/greetings/Ada').expect(200).expect({ message: 'Hello, Ada Lovelace!' });
    });

    it('maps domain errors to HTTP status codes', async () => {
      await request(app.getHttpServer()).get('/greetings/Nobody').expect(404);
    });
  });
});
`;
  return [
    setup,
    {
      path: `tests/example.test.${ext}`,
      purpose:
        'Runnable example: dependency injection, provider mocking and HTTP integration with supertest',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          {
            from: '@nestjs/common',
            named: [
              'Controller',
              'Get',
              'Injectable',
              'NotFoundException',
              'Param',
              'type INestApplication',
            ],
          },
          { from: '@nestjs/testing', named: ['Test'] },
          { from: 'supertest', default: 'request' },
        ],
        vitestNames: ['afterAll', 'beforeAll', 'beforeEach', 'describe', 'expect', 'it', 'vi'],
        body,
      }),
    },
  ];
}

type Role = 'controller' | 'service' | 'guard' | 'interceptor' | 'pipe' | 'filter' | 'module';

function roleOf(cls: ClassInfo): Role | undefined {
  const decorators = cls.decorators.map((d) => d.name);
  if (decorators.includes('Controller')) return 'controller';
  if (decorators.includes('Module')) return 'module';
  if (decorators.includes('Catch') || cls.implementsNames.includes('ExceptionFilter'))
    return 'filter';
  if (cls.implementsNames.includes('CanActivate')) return 'guard';
  if (cls.implementsNames.includes('NestInterceptor')) return 'interceptor';
  if (cls.implementsNames.includes('PipeTransform')) return 'pipe';
  if (decorators.includes('Injectable')) return 'service';
  return undefined;
}

interface DependencyPlan {
  declarations: string[];
  providers: string[];
  setup: string[];
  imports: ImportSpec[];
  unresolved: string[];
  /** Maps constructor parameter name -> mock variable. */
  mocks: Map<string, string>;
}

function importFor(
  name: string,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): ImportSpec | undefined {
  for (const entry of module.imports) {
    if (entry.defaultName === name)
      return { from: rebaseSpecifier(ctx.importPath, entry.from), default: name };
    if (entry.named.some((n) => (n.alias ?? n.name) === name)) {
      const original = entry.named.find((n) => (n.alias ?? n.name) === name);
      return {
        from: rebaseSpecifier(ctx.importPath, entry.from),
        named: [original?.alias ? `${original.name} as ${original.alias}` : name],
      };
    }
  }
  if (module.exports.some((s) => s.kind === 'class' && s.info.name === name))
    return { from: ctx.importPath, named: [name] };
  return undefined;
}

function rootIdentifier(text: string): string | undefined {
  return /^[A-Za-z_$][\w$]*/.exec(text)?.[0];
}

function dependenciesOf(
  cls: ClassInfo,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): DependencyPlan {
  const plan: DependencyPlan = {
    declarations: [],
    providers: [],
    setup: [],
    imports: [],
    unresolved: [],
    mocks: new Map(),
  };
  const ts = ctx.language === 'ts';
  for (const param of cls.constructorParams) {
    const injectDecorator = param.decorators.find((d) => d.name === 'Inject');
    const repo = param.decorators.find((d) => d.name === 'InjectRepository');
    const model = param.decorators.find((d) => d.name === 'InjectModel');
    const typeName = param.type?.trim();
    let token: string | undefined;
    const needed: string[] = [];

    if (repo?.args[0]) {
      token = `getRepositoryToken(${repo.args[0]})`;
      plan.imports.push({ from: '@nestjs/typeorm', named: ['getRepositoryToken'] });
      needed.push(rootIdentifier(repo.args[0]) ?? '');
    } else if (model?.args[0]) {
      token = `getModelToken(${model.args[0]})`;
      plan.imports.push({ from: '@nestjs/mongoose', named: ['getModelToken'] });
      needed.push(rootIdentifier(model.args[0]) ?? '');
    } else if (injectDecorator?.args[0]) {
      token = injectDecorator.args[0];
      needed.push(/^['"`]/.test(token) ? '' : (rootIdentifier(token) ?? ''));
    } else if (typeName && /^[A-Z]\w*$/.test(typeName)) {
      if (typeName === 'Reflector') {
        plan.imports.push({ from: '@nestjs/core', named: ['Reflector'] });
        plan.providers.push('Reflector');
        continue;
      }
      token = typeName;
      needed.push(typeName);
    }

    if (!token) {
      plan.unresolved.push(param.name);
      continue;
    }
    let resolvable = true;
    for (const identifier of needed.filter(Boolean)) {
      const spec = importFor(identifier, module, ctx);
      if (spec) plan.imports.push(spec);
      else resolvable = false;
    }
    if (!resolvable) {
      plan.unresolved.push(param.name);
      continue;
    }
    const variable = camelCase(param.name);
    plan.mocks.set(param.name, variable);
    plan.declarations.push(`let ${variable}${ts ? ': ReturnType<typeof createAutoMock>' : ''};`);
    plan.setup.push(`${variable} = createAutoMock();`);
    plan.providers.push(`{ provide: ${token}, useValue: ${variable} }`);
  }
  if (plan.mocks.size > 0)
    plan.imports.push({ from: 'kuwasafe-js/mocking', named: ['createAutoMock'] });
  return plan;
}

function decoratedArgument(
  param: ParamInfo,
  sc: SampleContext,
  ts: boolean,
): { value?: string; guessed: boolean } {
  const decorator = param.decorators.find((d) => ['Body', 'Query', 'Headers'].includes(d.name));
  const single = sampleArguments([{ ...param, optional: false }], sc);
  if (single.complete && single.args[0] !== undefined)
    return { value: single.args[0], guessed: single.guessed };
  if (decorator) return { value: ts ? '{} as never' : '{}', guessed: true };
  return { guessed: false };
}

function methodArguments(
  method: MethodInfo,
  sc: SampleContext,
  ts: boolean,
): { args: string[]; complete: boolean; unresolved: string[]; guessed: boolean } {
  const args: string[] = [];
  const unresolved: string[] = [];
  let guessed = false;
  for (const param of method.params) {
    const decorator = param.decorators.find((d) =>
      ['Req', 'Request', 'Res', 'Response'].includes(d.name),
    );
    if (decorator) {
      unresolved.push(param.name);
      continue;
    }
    const sample = decoratedArgument(param, sc, ts);
    if (sample.value === undefined) {
      if (!param.optional) unresolved.push(param.name);
      continue;
    }
    guessed ||= sample.guessed;
    args.push(sample.value);
  }
  return { args, complete: unresolved.length === 0, unresolved, guessed };
}

function routeLabel(cls: ClassInfo, method: MethodInfo): string | undefined {
  const verb = method.decorators.find((d) =>
    ['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Head', 'Options'].includes(d.name),
  );
  if (!verb) return undefined;
  const strip = (text: string | undefined): string => (text ?? '').replace(/^['"`]|['"`]$/g, '');
  const prefix = strip(cls.decorators.find((d) => d.name === 'Controller')?.args[0]);
  const route = strip(verb.args[0]);
  const joined = ['', prefix, route]
    .filter((part, i) => i === 0 || part)
    .join('/')
    .replace(/\/+/g, '/');
  return `${verb.name.toUpperCase()} ${joined || '/'}`;
}

function methodCases(
  cls: ClassInfo,
  instance: string,
  deps: DependencyPlan,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestCase[] {
  const sc = sampleContext(module, ctx);
  const ts = ctx.language === 'ts';
  const cases: TestCase[] = [];
  for (const method of cls.methods) {
    if (method.visibility !== 'public' || method.kind !== 'method' || method.isStatic) continue;
    const route = routeLabel(cls, method);
    const label = route ? `${method.name}() [${route}]` : `${method.name}()`;
    const samples = methodArguments(method, sc, ts);
    if (!samples.complete) {
      cases.push({
        title: `${label} with realistic input (${samples.unresolved.join(', ')})`,
        todo: true,
        review: `Could not build arguments for: ${samples.unresolved.join(', ')} (request/response objects or unknown types).`,
      });
      continue;
    }
    const call = `${instance}.${method.name}(${samples.args.join(', ')})`;
    const firstCollaborator = method.thisCalls.find((c) => deps.mocks.has(c.target));
    if (firstCollaborator) {
      const mock = deps.mocks.get(firstCollaborator.target) as string;
      cases.push({
        title: `${label} delegates to ${firstCollaborator.target}.${firstCollaborator.method}()`,
        isAsync: true,
        body: [
          'try {',
          `  await ${call};`,
          '} catch {',
          '  // The empty mock returns undefined; the call below is what this test verifies.',
          '}',
          `expect(${mock}.${firstCollaborator.method}).toHaveBeenCalled();`,
        ],
        review: [
          `Configure ${mock}.${firstCollaborator.method} with a realistic resolved value, call without the try/catch,`,
          'and assert the returned value and the exact call arguments.',
          ...(samples.guessed
            ? ['Some arguments were guessed (DTO bodies/queries become empty objects).']
            : []),
        ].join('\n'),
      });
    } else {
      const built = buildCallCase(
        label,
        () => call,
        method,
        { args: samples.args, complete: true, unresolved: [], guessed: samples.guessed },
        module,
      );
      cases.push(callPlanToCase(built));
    }
    for (const thrown of method.throws) {
      cases.push({
        title: `${label} throws ${thrown.expression}${thrown.condition ? ` when ${thrown.condition}` : ''}`,
        todo: true,
        review: `Source line ${thrown.line}. Arrange mocks that trigger it and assert the exception type.`,
      });
    }
  }
  return cases;
}

function diSuite(
  cls: ClassInfo,
  role: Role,
  module: ModuleAnalysis,
  ctx: GenerationContext,
): { suite: TestSuite; imports: ImportSpec[]; notes: string[] } {
  const ts = ctx.language === 'ts';
  const symbolName = cls.name;
  const deps = dependenciesOf(cls, module, ctx);
  const instance = camelCase(symbolName);
  const imports: ImportSpec[] = [...deps.imports, { from: '@nestjs/testing', named: ['Test'] }];
  const notes: string[] = [];

  if (deps.unresolved.length > 0) {
    const pending: TestSuite = {
      title: symbolName,
      cases: [
        {
          title: `can be created through dependency injection (${deps.unresolved.join(', ')})`,
          todo: true,
          review: `Could not determine providers for constructor parameter(s): ${deps.unresolved.join(', ')}. Add them to Test.createTestingModule({ providers: [...] }).`,
        },
      ],
    };
    return { suite: pending, imports: [], notes };
  }

  const metadata =
    role === 'controller'
      ? `controllers: [${symbolName}]${deps.providers.length > 0 ? `, providers: [${deps.providers.join(', ')}]` : ''}`
      : `providers: [${[symbolName, ...deps.providers].join(', ')}]`;
  const suite: TestSuite = {
    title: symbolName,
    declarations: [`let ${instance}${ts ? `: ${symbolName}` : ''};`, ...deps.declarations],
    beforeEach: [
      ...deps.setup,
      `const moduleRef = await Test.createTestingModule({ ${metadata} }).compile();`,
      `${instance} = moduleRef.get(${symbolName});`,
    ],
    asyncSetup: true,
    cases: [],
  };

  suite.cases.push({
    title: 'is defined (dependency injection resolves)',
    body: [`expect(${instance}).toBeDefined();`],
  });

  if (role === 'controller' || role === 'service') {
    suite.cases.push(...methodCases(cls, instance, deps, module, ctx));
    if (role === 'controller') {
      const routes = cls.methods
        .map((m) => routeLabel(cls, m))
        .filter((r): r is string => Boolean(r));
      if (routes.length > 0) {
        suite.cases.push({
          title: `serves its routes over HTTP (${routes.join(', ')})`,
          todo: true,
          review:
            'Create the app with createTestApp() from kuwasafe-js/nest (or moduleRef.createNestApplication()) and exercise the routes with supertest.',
        });
        notes.push(`${symbolName} routes: ${routes.join(', ')}`);
      }
    }
  } else if (role === 'guard') {
    imports.push(
      { from: '@nestjs/common', named: ['HttpException'] },
      { from: 'kuwasafe-js/nest', named: ['createMockExecutionContext'] },
    );
    suite.cases.push(
      {
        title: 'canActivate decides or rejects with an HttpException',
        isAsync: true,
        body: [
          'const context = createMockExecutionContext({ headers: {} });',
          'try {',
          `  const decision = await ${instance}.canActivate(context);`,
          "  expect(typeof decision).toBe('boolean');",
          '} catch (error) {',
          '  expect(error).toBeInstanceOf(HttpException);',
          '}',
        ],
        review:
          'Replace with explicit allow/deny cases using realistic headers, user and metadata.',
      },
      {
        title: 'allows a request with valid credentials',
        todo: true,
        review:
          'Build an execution context with valid credentials and assert canActivate resolves to true.',
      },
      {
        title: 'denies a request without credentials',
        todo: true,
        review:
          'Build an execution context without credentials and assert the denial (false or UnauthorizedException).',
      },
    );
  } else if (role === 'interceptor') {
    imports.push(
      { from: 'kuwasafe-js/nest', named: ['createMockExecutionContext', 'createMockCallHandler'] },
      { from: 'rxjs', named: ['lastValueFrom'] },
    );
    suite.cases.push(
      {
        title: 'passes the request on to the route handler',
        isAsync: true,
        body: [
          'const context = createMockExecutionContext();',
          'const handler = createMockCallHandler({ ok: true });',
          `const result = await lastValueFrom(await ${instance}.intercept(context, handler));`,
          'expect(handler.handle).toHaveBeenCalledTimes(1);',
          'expect(result).toBeDefined();',
        ],
        review:
          'Interceptors that short-circuit (e.g. caching) will not call handle(). Assert the transformation your interceptor performs.',
      },
      {
        title: 'transforms the handler result',
        todo: true,
        review: 'Assert how the response is mapped, logged or cached.',
      },
    );
  } else if (role === 'pipe') {
    imports.push({ from: '@nestjs/common', named: ['HttpException'] });
    suite.cases.push(
      {
        title: 'transform returns a value or rejects with an HttpException',
        body: [
          'try {',
          `  const output = ${instance}.transform('sample', { type: 'body' }${ts ? ' as never' : ''});`,
          '  expect(output).not.toBeUndefined();',
          '} catch (error) {',
          '  expect(error).toBeInstanceOf(HttpException);',
          '}',
        ],
        review:
          'Replace the sample with valid and invalid payloads and assert the exact output / exception.',
      },
      {
        title: 'transforms valid input',
        todo: true,
        review: 'Assert the coerced/validated value.',
      },
      {
        title: 'rejects invalid input',
        todo: true,
        review: 'Assert the BadRequestException (or equivalent) for invalid input.',
      },
    );
  } else if (role === 'filter') {
    imports.push(
      { from: 'kuwasafe-js/nest', named: ['createMockArgumentsHost'] },
      { from: '@nestjs/common', named: ['HttpException'] },
    );
    suite.cases.push({
      title: 'writes an error response',
      body: [
        'const { host, response } = createMockArgumentsHost();',
        `${instance}.catch(new HttpException('boom', 400), host);`,
        'expect(response.isEnded()).toBe(true);',
      ],
      review:
        'Assert the status code and body your filter produces for each exception type it catches.',
    });
  }
  return { suite, imports, notes };
}

export function planNestModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
): TestPlan | undefined {
  const suites: TestSuite[] = [];
  const imports: ImportSpec[] = [];
  const notes: string[] = [];
  for (const symbol of module.exports) {
    if (symbol.kind !== 'class') continue;
    const role = roleOf(symbol.info);
    if (!role) continue;
    if (role === 'module') {
      suites.push({
        title: symbol.info.name,
        cases: [
          {
            title: 'compiles with its providers',
            todo: true,
            review:
              'Modules usually import databases or other infrastructure. Override those providers with Test.createTestingModule({ imports: [Module] }).overrideProvider(...) before compiling.',
          },
        ],
      });
      continue;
    }
    const built = diSuite(symbol.info, role, module, ctx);
    suites.push(built.suite);
    imports.push(importForSymbol(symbol, module, ctx), ...built.imports);
    notes.push(...built.notes);
  }
  if (suites.length === 0) {
    // Plain classes inside a Nest project are covered by the generic strategy.
    const generic = module.exports.filter((s) => s.kind === 'class' && !roleOf(s.info));
    if (generic.length === 0) return undefined;
    for (const symbol of generic) {
      if (symbol.kind !== 'class') continue;
      suites.push(buildClassSuite(symbol, module, ctx));
      imports.push(importForSymbol(symbol, module, ctx));
    }
  }
  if (suites.length === 0) return undefined;
  return {
    imports: mergeImports(imports),
    preamble: [],
    suites,
    notes: [
      'Dependencies are replaced with auto-mocks (kuwasafe-js/mocking). Nest needs decorator metadata: the generated Vitest config uses unplugin-swc.',
      ...notes,
    ],
    adapterId: 'nest',
  };
}

export const nestAdapter: FrameworkAdapter = {
  id: 'nest',
  aliases: ['nestjs'],
  displayName: 'NestJS',
  priority: 80,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest', 'jest'],
  defaultEnvironment: 'node',
  limitations: [
    'NestJS projects must be written in TypeScript (decorator metadata).',
    'Vitest needs unplugin-swc to emit decorator metadata; this is added to the generated configuration.',
    'Generated tests cover dependency injection, delegation to collaborators and structural guard/pipe/interceptor/filter contracts; business rules are listed as todo items.',
    'Module-level tests (importing databases or queues) are listed as todo because they require infrastructure overrides.',
  ],
  detect,
  dependencies,
  runnerConfig,
  scaffold,
  generator: { plan: planNestModule },
};
