import path from 'node:path';
import type { AdapterRegistry } from './adapter.js';
import { nodeFs, type ProjectFileSystem } from './fs.js';
import {
  scanProject,
  type LanguageInfo,
  type ProjectSnapshot,
  type WorkspaceInfo,
} from './project.js';
import type { PackageManager } from './package-json.js';

/** Minimum confidence for a framework to be reported as detected. */
export const DETECTION_THRESHOLD = 0.5;

export interface FrameworkDetection {
  id: string;
  displayName: string;
  /** 0..1, rounded to two decimals. */
  confidence: number;
  evidence: string[];
  version?: string;
  priority: number;
}

export interface DetectionReport {
  rootDir: string;
  packageName?: string;
  language: LanguageInfo;
  packageManager: PackageManager;
  workspace: WorkspaceInfo;
  /** Every framework at or above the threshold, best first. */
  frameworks: FrameworkDetection[];
  /** The framework testing is configured for by default. */
  primary?: FrameworkDetection;
  /** Frameworks below the threshold that still showed some signal. */
  weakSignals: FrameworkDetection[];
  /** Per-package results for npm/yarn/pnpm workspaces. */
  packages: Array<{ name: string; dir: string; report: DetectionReport }>;
}

function round(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

/** Runs every adapter against an already scanned project. */
export async function detectFrameworks(
  project: ProjectSnapshot,
  registry: AdapterRegistry,
): Promise<Pick<DetectionReport, 'frameworks' | 'primary' | 'weakSignals'>> {
  const results = await Promise.all(
    registry.list().map(async (adapter) => {
      const detection = await adapter.detect(project);
      return { adapter, detection };
    }),
  );

  const toDetection = (
    adapter: ReturnType<AdapterRegistry['list']>[number],
    confidence: number,
    evidence: string[],
    version?: string,
  ): FrameworkDetection => {
    const entry: FrameworkDetection = {
      id: adapter.id,
      displayName: adapter.displayName,
      confidence: round(confidence),
      evidence,
      priority: adapter.priority,
    };
    if (version !== undefined) entry.version = version;
    return entry;
  };

  const all: FrameworkDetection[] = [];
  for (const { adapter, detection } of results) {
    if (detection && detection.confidence > 0) {
      all.push(toDetection(adapter, detection.confidence, detection.evidence, detection.version));
    }
  }

  let frameworks = all.filter((d) => d.confidence >= DETECTION_THRESHOLD);
  const weakSignals = all.filter((d) => d.confidence < DETECTION_THRESHOLD);

  if (frameworks.length === 0 && project.packageJson) {
    const fallback = registry.list().find((adapter) => adapter.fallback);
    if (fallback) {
      const existing = weakSignals.find((d) => d.id === fallback.id);
      frameworks = [
        toDetection(
          fallback,
          DETECTION_THRESHOLD,
          [
            ...(existing?.evidence ?? []),
            'No specific framework detected; using generic Node.js/JavaScript defaults',
          ],
          existing?.version,
        ),
      ];
    }
  }

  frameworks.sort(
    (a, b) => b.priority - a.priority || b.confidence - a.confidence || a.id.localeCompare(b.id),
  );
  weakSignals.sort((a, b) => b.confidence - a.confidence);
  const report: Pick<DetectionReport, 'frameworks' | 'primary' | 'weakSignals'> = {
    frameworks,
    weakSignals,
  };
  const primary = frameworks[0];
  if (primary) report.primary = primary;
  return report;
}

export interface DetectProjectOptions {
  fs?: ProjectFileSystem;
  /** Also detect each workspace package (default true). */
  includeWorkspaces?: boolean;
  maxFiles?: number;
}

/** Scans a directory and detects its frameworks, language and workspace layout. */
export async function detectProject(
  rootDir: string,
  registry: AdapterRegistry,
  options: DetectProjectOptions = {},
): Promise<DetectionReport> {
  const fs = options.fs ?? nodeFs;
  const scanOptions = {
    fs,
    ...(options.maxFiles === undefined ? {} : { maxFiles: options.maxFiles }),
  };
  const project = await scanProject(rootDir, scanOptions);
  return detectProjectFromSnapshot(project, registry, options);
}

export async function detectProjectFromSnapshot(
  project: ProjectSnapshot,
  registry: AdapterRegistry,
  options: DetectProjectOptions = {},
): Promise<DetectionReport> {
  const detected = await detectFrameworks(project, registry);
  const packages: DetectionReport['packages'] = [];
  if (options.includeWorkspaces !== false && project.workspace.isMonorepo) {
    for (const pkg of project.workspace.packages) {
      const childRoot = path.join(project.rootDir, pkg.dir);
      const childReport = await detectProject(childRoot, registry, {
        ...options,
        includeWorkspaces: false,
        fs: project.fs,
      });
      packages.push({ name: pkg.name, dir: pkg.dir, report: childReport });
    }
  }
  const report: DetectionReport = {
    rootDir: project.rootDir,
    language: project.language,
    packageManager: project.packageManager,
    workspace: project.workspace,
    ...detected,
    packages,
  };
  if (project.packageJson?.name) report.packageName = project.packageJson.name;
  return report;
}
