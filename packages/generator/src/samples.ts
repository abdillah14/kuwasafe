import type { ParamInfo, TypeDeclaration } from '@kuwasafe/core';

export interface SampleContext {
  types: TypeDeclaration[];
  /** Spy factory expression, e.g. `vi.fn` or `jest.fn`. */
  fn: string;
}

export interface SampleArguments {
  /** Source text for each argument, in order. */
  args: string[];
  /** False when some required parameter could not be given a realistic value. */
  complete: boolean;
  /** Names of parameters that could not be synthesised. */
  unresolved: string[];
  /** True when any value was guessed from a parameter name instead of a declared type. */
  guessed: boolean;
}

const MAX_DEPTH = 3;

/** Splits `text` on `separator` characters that are not nested inside brackets, generics or quotes. */
export function splitTopLevel(text: string, separators: string[]): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quote) {
      current += char;
      if (char === quote && text[i - 1] !== '\\') quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      current += char;
      continue;
    }
    if ('([{<'.includes(char)) depth += 1;
    else if (')]}>'.includes(char) && !(char === '>' && text[i - 1] === '=')) depth -= 1;
    if (depth === 0 && separators.includes(char)) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function stringForName(name: string): string {
  const lower = name.toLowerCase();
  if (/e-?mail/.test(lower)) return "'user@example.com'";
  if (/url|uri|href|link/.test(lower)) return "'https://example.com/path'";
  if (/pass(word)?$|^pwd|secret/.test(lower)) return "'s3cret-Passw0rd'";
  if (/user(name)?$|^login/.test(lower)) return "'alice'";
  if (/^(path|file|filename|dir|directory)$/.test(lower)) return "'/tmp/sample.txt'";
  // Values that built-ins such as Intl validate strictly.
  if (/currency/.test(lower)) return "'USD'";
  if (/locale|lang(uage)?$/.test(lower)) return "'en-US'";
  if (/time ?zone|^tz$/.test(lower)) return "'UTC'";
  if (/country(code)?$/.test(lower)) return "'US'";
  if (/token|apikey|key$/.test(lower)) return "'sample-token'";
  if (/^id$|id$/.test(lower)) return "'sample-id'";
  return "'sample'";
}

const NUMERIC_NAME =
  /^(n|num|number|a|b|c|x|y|z|count|index|idx|limit|offset|page|amount|price|total|quantity|qty|age|width|height|size|length|min|max|value|ms|seconds|timeout|port)$/i;
const STRING_NAME =
  /^(name|firstname|lastname|title|text|str|string|label|message|msg|email|url|uri|path|password|username|user|input|word|description|content|key|token|prefix|suffix|slug|query|search|id)$/i;
const BOOLEAN_NAME =
  /^(is|has|should|can|enable|enabled|disable|disabled|flag|force|verbose|active|visible)([A-Z_]|$)/i;
const CALLBACK_NAME = /^(cb|callback|fn|func|handler|listener|next|done|on[A-Z]\w*)$/;

/** Guesses a value from a parameter name when no type information exists (plain JavaScript). */
function sampleFromName(name: string, index: number, ctx: SampleContext): string | undefined {
  if (CALLBACK_NAME.test(name)) return `${ctx.fn}()`;
  if (BOOLEAN_NAME.test(name)) return 'true';
  if (
    /^(numbers|nums|values|list|items|array|arr|args|elements|entries|ids|names|tags|rows)$/i.test(
      name,
    )
  ) {
    return /^(numbers|nums)$/i.test(name) ? '[1, 2, 3]' : '[]';
  }
  if (
    /^(options|opts|config|settings|data|payload|params|props|body|context|ctx|input)$/i.test(
      name,
    ) &&
    !STRING_NAME.test(name)
  )
    return '{}';
  if (NUMERIC_NAME.test(name) && !STRING_NAME.test(name)) return String(index + 2);
  if (STRING_NAME.test(name)) return stringForName(name);
  return undefined;
}

function resolveAlias(name: string, ctx: SampleContext): TypeDeclaration | undefined {
  return ctx.types.find((t) => t.name === name);
}

/**
 * Builds a source-code literal for a TypeScript type given as text. Returns `undefined` when no
 * realistic value can be derived, so callers can fall back to a `todo` instead of guessing.
 */
export function sampleForType(
  typeText: string | undefined,
  name: string,
  index: number,
  ctx: SampleContext,
  depth = 0,
): string | undefined {
  if (typeText === undefined) return sampleFromName(name, index, ctx);
  if (depth > MAX_DEPTH) return undefined;
  const text = typeText.trim().replace(/^readonly\s+/, '');

  const union = splitTopLevel(text, ['|']);
  if (union.length > 1) {
    const members = union.filter((m) => m !== 'null' && m !== 'undefined');
    if (members.length === 0) return 'undefined';
    for (const member of members) {
      const sample = sampleForType(member, name, index, ctx, depth + 1);
      if (sample !== undefined) return sample;
    }
    return undefined;
  }

  switch (text) {
    case 'string':
      return stringForName(name);
    case 'number':
      return String(index + 2);
    case 'boolean':
      return 'true';
    case 'bigint':
      return '1n';
    case 'null':
      return 'null';
    case 'undefined':
    case 'void':
      return 'undefined';
    case 'Date':
      return "new Date('2024-01-01T00:00:00.000Z')";
    case 'RegExp':
      return '/sample/';
    case 'object':
    case 'Object':
    case '{}':
      return '{}';
    case 'Function':
      return `${ctx.fn}()`;
    case 'any':
    case 'unknown':
      return sampleFromName(name, index, ctx);
    case 'never':
      return undefined;
    default:
  }

  if (/^(['"`]).*\1$/.test(text)) return text.startsWith('`') ? `'${text.slice(1, -1)}'` : text;
  if (/^-?\d+(\.\d+)?$/.test(text) || text === 'true' || text === 'false') return text;

  if (text.startsWith('(') && text.includes('=>')) return `${ctx.fn}()`;
  if (text.startsWith('new ') && text.includes('=>')) return undefined;

  const arrayMatch = /^(?:ReadonlyArray|Array)<(.+)>$/.exec(text);
  const element = arrayMatch?.[1] ?? (text.endsWith('[]') ? text.slice(0, -2) : undefined);
  if (element !== undefined) {
    const inner = sampleForType(element.replace(/^\((.*)\)$/, '$1'), name, index, ctx, depth + 1);
    return inner === undefined ? '[]' : `[${inner}]`;
  }
  if (text.startsWith('[') && text.endsWith(']')) {
    const items = splitTopLevel(text.slice(1, -1), [',']).map((item) =>
      sampleForType(item.replace(/^\w+\??:\s*/, ''), name, index, ctx, depth + 1),
    );
    return items.some((i) => i === undefined) ? undefined : `[${items.join(', ')}]`;
  }

  const generic = /^(\w+)<(.+)>$/.exec(text);
  if (generic) {
    const [, outer, inner] = generic as unknown as [string, string, string];
    if (outer === 'Promise') {
      const value = sampleForType(inner, name, index, ctx, depth + 1);
      return value === undefined ? undefined : `Promise.resolve(${value})`;
    }
    if (outer === 'Record' || outer === 'Partial' || outer === 'Map' || outer === 'WeakMap') {
      return outer === 'Map' || outer === 'WeakMap' ? 'new Map()' : '{}';
    }
    if (outer === 'Set' || outer === 'WeakSet') return 'new Set()';
    if (outer === 'Required' || outer === 'Readonly')
      return sampleForType(inner, name, index, ctx, depth + 1);
    return undefined;
  }

  if (text.startsWith('{') && text.endsWith('}')) {
    const body = text.slice(1, -1).trim();
    if (body === '') return '{}';
    if (/^\[\s*\w+\s*:\s*\w+\s*\]/.test(body)) return '{}';
    return sampleObject(
      splitTopLevel(body, [';', ',', '\n']).map(parseMember),
      name,
      index,
      ctx,
      depth,
    );
  }

  const declared = resolveAlias(text, ctx);
  if (declared) {
    if (declared.aliasText !== undefined)
      return sampleForType(declared.aliasText, name, index, ctx, depth + 1);
    if (!declared.complete) return undefined;
    return sampleObject(
      declared.members.map((m) => ({ key: m.name, type: m.type, optional: m.optional })),
      name,
      index,
      ctx,
      depth,
    );
  }
  return undefined;
}

interface Member {
  key: string;
  type: string | undefined;
  optional: boolean;
}

function parseMember(text: string): Member {
  const match = /^(?:readonly\s+)?(['"]?[\w$-]+['"]?)(\?)?\s*:\s*([\s\S]+)$/.exec(text.trim());
  if (!match) return { key: text.trim(), type: undefined, optional: false };
  return {
    key: (match[1] as string).replace(/['"]/g, ''),
    type: match[3],
    optional: Boolean(match[2]),
  };
}

function sampleObject(
  members: Member[],
  _name: string,
  index: number,
  ctx: SampleContext,
  depth: number,
): string | undefined {
  const entries: string[] = [];
  for (const member of members) {
    if (member.optional) continue;
    if (member.type === undefined) return undefined;
    const value = sampleForType(member.type, member.key, index, ctx, depth + 1);
    if (value === undefined) return undefined;
    entries.push(
      `${/^[A-Za-z_$][\w$]*$/.test(member.key) ? member.key : `'${member.key}'`}: ${value}`,
    );
  }
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
}

/** Synthesises arguments for a call. Optional trailing parameters are omitted when they cannot be sampled. */
export function sampleArguments(params: ParamInfo[], ctx: SampleContext): SampleArguments {
  const result: SampleArguments = { args: [], complete: true, unresolved: [], guessed: false };
  let truncated = false;
  params.forEach((param, index) => {
    if (param.rest) return;
    if (truncated) {
      if (!param.optional) {
        result.complete = false;
        result.unresolved.push(param.name);
      }
      return;
    }
    if (param.destructured && param.type === undefined) {
      result.complete = false;
      result.unresolved.push(param.name);
      return;
    }
    const sample = sampleForType(param.type, param.name, index, ctx);
    if (sample === undefined) {
      if (param.optional) {
        truncated = true;
        return;
      }
      result.complete = false;
      result.unresolved.push(param.name);
      return;
    }
    if (param.type === undefined || /^(any|unknown)$/.test(param.type.trim()))
      result.guessed = true;
    result.args.push(sample);
  });
  return result;
}
