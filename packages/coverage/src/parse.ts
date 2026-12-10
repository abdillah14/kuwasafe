import path from 'node:path';
import {
  nodeFs,
  toPosix,
  type CoverageMetric,
  type CoverageSummary,
  type CoverageTotals,
  type FileCoverage,
  type ProjectFileSystem,
} from '@kuwasafe/core';

export function metric(covered: number, total: number): CoverageMetric {
  return { total, covered, pct: total === 0 ? 100 : round((covered / total) * 100) };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function toMetric(raw: unknown): CoverageMetric {
  const value = raw as { total?: unknown; covered?: unknown } | undefined;
  const total = typeof value?.total === 'number' ? value.total : 0;
  const covered = typeof value?.covered === 'number' ? value.covered : 0;
  return metric(covered, total);
}

function toTotals(raw: unknown): CoverageTotals {
  const value = raw as Record<string, unknown> | undefined;
  return {
    lines: toMetric(value?.['lines']),
    statements: toMetric(value?.['statements']),
    functions: toMetric(value?.['functions']),
    branches: toMetric(value?.['branches']),
  };
}

function relativeKey(rootDir: string, key: string): string {
  const normalised = toPosix(key);
  if (path.isAbsolute(key) || /^[A-Za-z]:/.test(key)) {
    const relative = path.relative(rootDir, key);
    // A file outside the project keeps its absolute path so it is never confused with a project file.
    return relative.startsWith('..') ? normalised : toPosix(relative);
  }
  return normalised.replace(/^\.\//, '');
}

/** Parses Istanbul/V8 `coverage-summary.json` (the `json-summary` reporter). */
export function parseCoverageSummary(content: string, rootDir: string): CoverageSummary {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    throw new Error(`Coverage summary is not valid JSON: ${(error as Error).message}`, {
      cause: error,
    });
  }
  if (typeof data !== 'object' || data === null || !('total' in data)) {
    throw new Error('Coverage summary has no "total" entry.');
  }
  const record = data as Record<string, unknown>;
  const files: FileCoverage[] = Object.entries(record)
    .filter(([key]) => key !== 'total')
    .map(([key, value]) => ({ path: relativeKey(rootDir, key), totals: toTotals(value) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { totals: toTotals(record['total']), files };
}

/**
 * Parses an LCOV trace file. LCOV has no statement counters, so statements mirror lines.
 */
export function parseLcov(content: string, rootDir: string): CoverageSummary {
  const files: FileCoverage[] = [];
  let current:
    | { path: string; lf: number; lh: number; fnf: number; fnh: number; brf: number; brh: number }
    | undefined;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      current = {
        path: relativeKey(rootDir, line.slice(3)),
        lf: 0,
        lh: 0,
        fnf: 0,
        fnh: 0,
        brf: 0,
        brh: 0,
      };
    } else if (current) {
      const [tag, value] = [
        line.slice(0, line.indexOf(':')),
        Number(line.slice(line.indexOf(':') + 1)),
      ];
      if (tag === 'LF') current.lf = value;
      else if (tag === 'LH') current.lh = value;
      else if (tag === 'FNF') current.fnf = value;
      else if (tag === 'FNH') current.fnh = value;
      else if (tag === 'BRF') current.brf = value;
      else if (tag === 'BRH') current.brh = value;
      else if (line === 'end_of_record') {
        files.push({
          path: current.path,
          totals: {
            lines: metric(current.lh, current.lf),
            statements: metric(current.lh, current.lf),
            functions: metric(current.fnh, current.fnf),
            branches: metric(current.brh, current.brf),
          },
        });
        current = undefined;
      }
    }
  }
  return {
    totals: sumTotals(files.map((f) => f.totals)),
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
  };
}

/** Adds up per-file totals into overall totals. */
export function sumTotals(all: CoverageTotals[]): CoverageTotals {
  const sum = (key: keyof CoverageTotals): CoverageMetric => {
    let covered = 0;
    let total = 0;
    for (const totals of all) {
      covered += totals[key].covered;
      total += totals[key].total;
    }
    return metric(covered, total);
  };
  return {
    lines: sum('lines'),
    statements: sum('statements'),
    functions: sum('functions'),
    branches: sum('branches'),
  };
}

/**
 * Reads coverage from `directory` (relative to `rootDir`): `coverage-summary.json` when present,
 * otherwise `lcov.info`. Returns `undefined` when no coverage output exists.
 */
export async function readCoverage(
  rootDir: string,
  directory: string,
  fs: ProjectFileSystem = nodeFs,
): Promise<CoverageSummary | undefined> {
  const base = path.resolve(rootDir, directory);
  const summary = await fs.readFileIfExists(path.join(base, 'coverage-summary.json'));
  if (summary !== undefined) return parseCoverageSummary(summary, rootDir);
  const lcov = await fs.readFileIfExists(path.join(base, 'lcov.info'));
  if (lcov !== undefined) return parseLcov(lcov, rootDir);
  return undefined;
}
