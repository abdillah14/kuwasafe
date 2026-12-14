export interface LockedPackage {
  name: string;
  version: string;
  direct: boolean;
}

export function parsePackageLock(text: string, includeDev: boolean): LockedPackage[] {
  const parsed = JSON.parse(text) as {
    packages?: Record<string, { version?: string; dev?: boolean; optional?: boolean }>;
    dependencies?: Record<string, { version?: string; dev?: boolean }>;
  };
  const out: LockedPackage[] = [];
  if (parsed.packages) {
    for (const [key, value] of Object.entries(parsed.packages)) {
      if (!key || !value.version) continue;
      if (!includeDev && value.dev) continue;
      const simple = key.replace(/^node_modules\//, '');
      if (!simple) continue;
      const name = packageNameFromNodeModulesPath(simple);
      if (!name) continue;
      out.push({
        name,
        version: value.version,
        direct: !key.slice('node_modules/'.length).includes('/node_modules/'),
      });
    }
    return unique(out);
  }
  walkLegacy(parsed.dependencies ?? {}, includeDev, true, out);
  return unique(out);
}

function packageNameFromNodeModulesPath(simple: string): string | undefined {
  const last = simple.split('/node_modules/').pop();
  if (!last) return undefined;
  if (last.startsWith('@')) {
    const parts = last.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : undefined;
  }
  return last.split('/')[0];
}

function walkLegacy(
  deps: Record<string, { version?: string; dev?: boolean; dependencies?: Record<string, unknown> }>,
  includeDev: boolean,
  direct: boolean,
  out: LockedPackage[],
): void {
  for (const [name, value] of Object.entries(deps)) {
    if (!value.version) continue;
    if (!includeDev && value.dev) continue;
    out.push({ name, version: value.version.replace(/^[=v]/, ''), direct });
    if (value.dependencies) {
      walkLegacy(
        value.dependencies as Record<
          string,
          { version?: string; dev?: boolean; dependencies?: Record<string, unknown> }
        >,
        includeDev,
        false,
        out,
      );
    }
  }
}

function yarnNameFromDescriptor(descriptor: string): string | undefined {
  const trimmed = descriptor.trim().replace(/^"|"$/g, '');
  if (!trimmed || trimmed.startsWith('__metadata') || trimmed.startsWith('#')) return undefined;
  const npm =
    /^(?:"?(@[^@]+\/[^@"\s]+|[^@"]+))@(?:(?:npm|workspace|patch|file|link|portal):)?/.exec(trimmed);
  if (npm?.[1] && !npm[1].startsWith('__')) return npm[1];
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return undefined;
  return trimmed.slice(0, at).replace(/^"|"$/g, '');
}

/** Yarn classic and Berry lockfiles. Unreadable blocks are skipped, never guessed. */
export function parseYarnLock(text: string): LockedPackage[] {
  const out: LockedPackage[] = [];
  const blocks = text.split(/\n(?=\S)/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const header = (lines[0] ?? '').replace(/:$/, '');
    if (!header || header.startsWith('#')) continue;
    const versionMatch = /^\s+version:?\s+"?([^"\s]+)"?/m.exec(block);
    if (!versionMatch) continue;
    const version = versionMatch[1]!;
    if (
      version.startsWith('workspace:') ||
      version.startsWith('file:') ||
      version.startsWith('link:')
    ) {
      continue;
    }
    const descriptors = header.split(/,\s*/);
    const name = descriptors.map(yarnNameFromDescriptor).find(Boolean);
    if (!name) continue;
    out.push({ name, version, direct: false });
  }
  return unique(out);
}

/**
 * pnpm lockfile v5–v9. Reads `packages` / `snapshots` keys and `importers` for direct dependencies.
 * v5 uses `/name/version`; later versions use `name@version`.
 */
export function parsePnpmLock(text: string): LockedPackage[] {
  const out: LockedPackage[] = [];
  const v5 = /^\s{2}\/((?:@[^/\s]+\/)?[^/@\s]+)\/([^:\s(]+)(?:\([^)]*\))?:/gm;
  let match: RegExpExecArray | null;
  while ((match = v5.exec(text))) {
    out.push({ name: match[1]!, version: match[2]!, direct: false });
  }

  const modern = /^\s{2}((?:@[^/\s]+\/)?[^@/\s]+)@([^:\s(]+)(?:\([^)]*\))?:/gm;
  while ((match = modern.exec(text))) {
    out.push({ name: match[1]!, version: match[2]!, direct: false });
  }

  const importerDirect =
    /^\s{6}((?:@[^/\s]+\/)?[^:\s]+):\n(?:\s{8}.+\n)*?\s{8}version:\s*([^\s]+)/gm;
  while ((match = importerDirect.exec(text))) {
    const version = match[2]!.replace(/\(.+\)$/, '');
    if (
      version.startsWith('link:') ||
      version.startsWith('file:') ||
      version.startsWith('workspace:')
    ) {
      continue;
    }
    out.push({ name: match[1]!, version, direct: true });
  }

  const importerInline = /^\s{6}((?:@[^/\s]+\/)?[^:\s]+):\s*([^\s]+)/gm;
  while ((match = importerInline.exec(text))) {
    const version = match[2]!.replace(/\(.+\)$/, '');
    if (
      !version ||
      version.startsWith('link:') ||
      version.startsWith('file:') ||
      version.startsWith('workspace:') ||
      version.includes(':')
    ) {
      continue;
    }
    out.push({ name: match[1]!, version, direct: true });
  }
  return unique(out);
}

function unique(packages: LockedPackage[]): LockedPackage[] {
  const seen = new Map<string, LockedPackage>();
  for (const pkg of packages) {
    if (
      !pkg.name ||
      !pkg.version ||
      pkg.version === 'link:' ||
      pkg.version.startsWith('file:') ||
      pkg.version.startsWith('workspace:') ||
      pkg.version.startsWith('link:')
    ) {
      continue;
    }
    const key = `${pkg.name}@${pkg.version}`;
    const existing = seen.get(key);
    if (!existing || pkg.direct) seen.set(key, pkg);
  }
  return [...seen.values()];
}

export function markDirect(
  packages: LockedPackage[],
  declared: Map<string, string>,
): LockedPackage[] {
  return packages.map((pkg) => ({ ...pkg, direct: pkg.direct || declared.has(pkg.name) }));
}
