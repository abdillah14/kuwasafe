import type {
  AdapterContext,
  AdapterDetection,
  DependencySpec,
  FrameworkAdapter,
  GenerationContext,
  ModuleAnalysis,
  ProjectSnapshot,
  RunnerConfigSpec,
  ScaffoldFile,
  TestPlan,
  TestSuite,
} from '@kuwasafe/core';
import {
  buildClassSuite,
  buildFunctionSuite,
  exampleFile,
  importForSymbol,
  lang,
  mergeImports,
  runnerDependencies,
  testExt,
} from '@kuwasafe/generator/plan';

const NODE_BUILTIN_IMPORT =
  /(?:from\s+|require\()\s*['"](?:node:[a-z/_]+|fs|path|os|http|https|crypto|stream|events|child_process|url|util|zlib|net)['"]/;

async function detect(project: ProjectSnapshot): Promise<AdapterDetection | undefined> {
  const evidence: string[] = [];
  let confidence = 0;
  const pkg = project.packageJson;
  if (!pkg) return undefined;
  if (pkg.engines?.['node']) {
    confidence += 0.2;
    evidence.push(`engines.node = ${pkg.engines['node']}`);
  }
  if (pkg.bin) {
    confidence += 0.2;
    evidence.push('package.json declares a "bin" entry');
  }
  if (pkg.main || pkg['exports']) {
    confidence += 0.1;
    evidence.push('package.json declares an entry point');
  }
  if (project.hasDependency('@types/node')) {
    confidence += 0.15;
    evidence.push('@types/node dependency');
  }
  const samples = await project.sampleSources(40);
  const usesBuiltins = samples.some((sample) => NODE_BUILTIN_IMPORT.test(sample.content));
  if (usesBuiltins) {
    confidence += 0.25;
    evidence.push('source imports Node.js built-in modules');
  }
  if (project.hasRootFile('.nvmrc', '.node-version')) {
    confidence += 0.1;
    evidence.push('.nvmrc / .node-version present');
  }
  if (confidence === 0) return undefined;
  const result: AdapterDetection = { confidence: Math.min(confidence, 0.95), evidence };
  const engine = pkg.engines?.['node'];
  if (engine) result.version = engine;
  return result;
}

function dependencies(ctx: AdapterContext): DependencySpec[] {
  return runnerDependencies(ctx);
}

function runnerConfig(ctx: AdapterContext): RunnerConfigSpec {
  return {
    environment: ctx.environment,
    globals: true,
    plugins: [],
    setupFiles: ctx.config.setupFiles,
  };
}

function scaffold(ctx: AdapterContext): ScaffoldFile[] {
  const spy = ctx.runner === 'jest' ? 'jest' : 'vi';
  // Jest injects `jest` per module instead of exposing a global, so it is registered explicitly.
  const register = ctx.runner === 'jest' ? '\nconfigureMocking(jest);\n' : '';
  const body = `${register}
// A tiny unit under test, defined inline so this example is self-contained.
function greet(name${lang(ctx, ': string')})${lang(ctx, ': string')} {
  return \`Hello, \${name}!\`;
}

function readPort()${lang(ctx, ': number')} {
  return Number(process.env.PORT ?? 3000);
}

describe('kuwasafe example (Node.js)', () => {
  it('tests a pure function', () => {
    expect(greet('World')).toBe('Hello, World!');
  });

  it('isolates environment variables', () => {
    const env = mockEnv({ PORT: '8080' });
    try {
      expect(readPort()).toBe(8080);
    } finally {
      env.restore();
    }
    expect(readPort()).toBe(Number(process.env.PORT ?? 3000));
  });

  it('controls time deterministically', () => {
    const timers = mockTimers({ now: new Date('2024-01-01T00:00:00Z') });
    const callback = ${spy}.fn();
    setTimeout(callback, 1000);
    timers.advance(999);
    expect(callback).not.toHaveBeenCalled();
    timers.advance(1);
    expect(callback).toHaveBeenCalledTimes(1);
    timers.restore();
  });
});
`;
  return [
    {
      path: `tests/example.test.${testExt(ctx)}`,
      purpose: 'Runnable example: pure function, environment variable and timer mocking',
      kind: 'example',
      content: exampleFile({
        ctx,
        imports: [
          {
            from: 'kuwasafe-js/mocking',
            named:
              ctx.runner === 'jest'
                ? ['configureMocking', 'mockEnv', 'mockTimers']
                : ['mockEnv', 'mockTimers'],
          },
        ],
        vitestNames: ['describe', 'it', 'expect', 'vi'],
        body,
      }),
    },
  ];
}

/** Plain functions and classes: the generic strategy every other adapter falls back to. */
export function planGenericModule(
  module: ModuleAnalysis,
  ctx: GenerationContext,
  adapterId = 'node',
): TestPlan | undefined {
  const suites: TestSuite[] = [];
  const imports = [];
  for (const symbol of module.exports) {
    if (symbol.kind === 'function') {
      if (symbol.info.usesJsx || symbol.info.returnKind === 'jsx') continue;
      suites.push(buildFunctionSuite(symbol, module, ctx));
      imports.push(importForSymbol(symbol, module, ctx));
    } else if (symbol.kind === 'class') {
      suites.push(buildClassSuite(symbol, module, ctx));
      imports.push(importForSymbol(symbol, module, ctx));
    }
  }
  if (suites.length === 0) return undefined;
  const notes: string[] = [];
  if (
    module.imports.some((i) =>
      /^(?:node:)?(?:fs|fs\/promises|child_process|net|http|https)$/.test(i.from),
    )
  ) {
    notes.push(
      'This module uses I/O (filesystem, network or processes). Mock those dependencies before asserting behaviour.',
    );
  }
  return { imports: mergeImports(imports), preamble: [], suites, notes, adapterId };
}

export const nodeAdapter: FrameworkAdapter = {
  id: 'node',
  aliases: ['javascript', 'typescript'],
  displayName: 'Node.js / JavaScript / TypeScript',
  priority: 10,
  fallback: true,
  supportedRunners: ['vitest', 'jest'],
  scaffoldRunners: ['vitest', 'jest'],
  defaultEnvironment: 'node',
  limitations: [
    'Generated tests cover functions and classes; stream, event-emitter and filesystem code needs hand-written tests (helpers are provided in kuwasafe-js/node).',
    'Jest scaffolding assumes CommonJS JavaScript or TypeScript through ts-jest. Jest ESM mode is not scaffolded.',
  ],
  detect,
  dependencies,
  runnerConfig,
  scaffold,
  generator: { plan: (module, ctx) => planGenericModule(module, ctx, 'node') },
};
