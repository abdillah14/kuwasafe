import type { TypeDeclaration, TypeKind, VueComponentInfo } from '@kuwasafe/core';
import ts from 'typescript';

export interface VueScript {
  content: string;
  lang: 'ts' | 'js' | 'tsx';
  setup: boolean;
}

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

/** Extracts and concatenates the `<script>` / `<script setup>` blocks of a single file component. */
export function extractVueScript(source: string): VueScript {
  const blocks: string[] = [];
  let lang: VueScript['lang'] = 'js';
  let setup = false;
  for (const match of source.matchAll(SCRIPT_BLOCK)) {
    const attributes = match[1] ?? '';
    const langMatch = /\blang\s*=\s*["']?(\w+)/.exec(attributes);
    if (langMatch?.[1] === 'ts' || langMatch?.[1] === 'tsx') lang = langMatch[1];
    if (/\bsetup\b/.test(attributes)) setup = true;
    blocks.push(match[2] ?? '');
  }
  return { content: blocks.join('\n'), lang, setup };
}

export function extractVueTemplate(source: string): string | undefined {
  const start = /<template\b[^>]*>/i.exec(source);
  if (!start) return undefined;
  const end = source.lastIndexOf('</template>');
  return end > start.index ? source.slice(start.index + start[0].length, end) : undefined;
}

function pascalCase(fileName: string): string {
  return fileName
    .replace(/\.vue$/i, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

const RUNTIME_TYPES: Record<string, { type: string; kind: TypeKind }> = {
  String: { type: 'string', kind: 'string' },
  Number: { type: 'number', kind: 'number' },
  Boolean: { type: 'boolean', kind: 'boolean' },
  Array: { type: 'unknown[]', kind: 'array' },
  Object: { type: 'Record<string, unknown>', kind: 'object' },
  Function: { type: '(...args: unknown[]) => unknown', kind: 'function' },
  Date: { type: 'Date', kind: 'date' },
};

type VueProp = VueComponentInfo['props'][number];

function kindFromTypeText(type: string): TypeKind {
  const text = type.trim();
  if (text === 'string' || text === 'number' || text === 'boolean') return text;
  if (text.endsWith('[]') || text.startsWith('Array<')) return 'array';
  if (/^[{]/.test(text) || text.startsWith('Record<')) return 'object';
  if (text.includes('=>')) return 'function';
  if (text.includes('|')) return 'union';
  return 'reference';
}

function propsFromRuntimeObject(object: ts.ObjectLiteralExpression, sf: ts.SourceFile): VueProp[] {
  const props: VueProp[] = [];
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) continue;
    const name = property.name.getText(sf).replace(/^['"]|['"]$/g, '');
    let constructors: string[] = [];
    let required = false;
    if (ts.isPropertyAssignment(property)) {
      const value = property.initializer;
      if (ts.isIdentifier(value)) constructors = [value.text];
      else if (ts.isArrayLiteralExpression(value))
        constructors = value.elements.filter(ts.isIdentifier).map((el) => el.text);
      else if (ts.isObjectLiteralExpression(value)) {
        for (const inner of value.properties) {
          if (!ts.isPropertyAssignment(inner)) continue;
          const key = inner.name.getText(sf);
          if (key === 'required') required = inner.initializer.kind === ts.SyntaxKind.TrueKeyword;
          if (key === 'type') {
            if (ts.isIdentifier(inner.initializer)) constructors = [inner.initializer.text];
            else if (ts.isArrayLiteralExpression(inner.initializer))
              constructors = inner.initializer.elements
                .filter(ts.isIdentifier)
                .map((el) => el.text);
            else if (
              ts.isAsExpression(inner.initializer) &&
              inner.initializer.type.getText(sf).startsWith('PropType<')
            ) {
              const arg = (
                inner.initializer.type as ts.TypeReferenceNode
              ).typeArguments?.[0]?.getText(sf);
              if (arg) constructors = [`@${arg}`];
            }
          }
        }
      }
    }
    const resolved = constructors
      .map((c) =>
        c.startsWith('@')
          ? { type: c.slice(1), kind: kindFromTypeText(c.slice(1)) }
          : RUNTIME_TYPES[c],
      )
      .filter((x): x is { type: string; kind: TypeKind } => x !== undefined);
    const prop: VueProp = {
      name,
      typeKind:
        resolved.length === 1
          ? (resolved[0] as { kind: TypeKind }).kind
          : resolved.length > 1
            ? 'union'
            : 'unknown',
      required,
    };
    if (resolved.length > 0) prop.type = resolved.map((r) => r.type).join(' | ');
    props.push(prop);
  }
  return props;
}

function propsFromType(
  typeNode: ts.TypeNode,
  sf: ts.SourceFile,
  types: TypeDeclaration[],
  withDefaults: Set<string>,
): VueProp[] {
  if (ts.isTypeLiteralNode(typeNode)) {
    const props: VueProp[] = [];
    for (const member of typeNode.members) {
      if (!ts.isPropertySignature(member) || !member.type) continue;
      const name = member.name.getText(sf).replace(/^['"]|['"]$/g, '');
      const typeText = member.type.getText(sf);
      props.push({
        name,
        type: typeText,
        typeKind: kindFromTypeText(typeText),
        required: !member.questionToken && !withDefaults.has(name),
      });
    }
    return props;
  }
  if (ts.isTypeReferenceNode(typeNode)) {
    const declaration = types.find((t) => t.name === typeNode.typeName.getText(sf));
    if (declaration) {
      return declaration.members.map((m) => ({
        name: m.name,
        type: m.type,
        typeKind: m.typeKind === 'reference' ? kindFromTypeText(m.type) : m.typeKind,
        required: !m.optional && !withDefaults.has(m.name),
      }));
    }
  }
  return [];
}

function emitsFromType(typeNode: ts.TypeNode, sf: ts.SourceFile): string[] {
  const names: string[] = [];
  if (ts.isTypeLiteralNode(typeNode)) {
    for (const member of typeNode.members) {
      if (ts.isCallSignatureDeclaration(member)) {
        const first = member.parameters[0]?.type;
        if (first && ts.isLiteralTypeNode(first) && ts.isStringLiteral(first.literal))
          names.push(first.literal.text);
      } else if (ts.isPropertySignature(member)) {
        names.push(member.name.getText(sf).replace(/^['"]|['"]$/g, ''));
      }
    }
  }
  return names;
}

function stringsOf(array: ts.ArrayLiteralExpression): string[] {
  return array.elements.filter(ts.isStringLiteralLike).map((el) => el.text);
}

/** Extracts props, emits and slots of a Vue single file component. */
export function analyzeVueSource(
  source: string,
  fileName: string,
  sf: ts.SourceFile,
  types: TypeDeclaration[],
): VueComponentInfo {
  const script = extractVueScript(source);
  const template = extractVueTemplate(source);
  const info: VueComponentInfo = {
    name: pascalCase(fileName),
    props: [],
    emits: [],
    slots: [],
    usesScriptSetup: script.setup,
    hasTemplate: template !== undefined,
  };

  const withDefaults = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (callee === 'withDefaults') {
        const defaults = node.arguments[1];
        if (defaults && ts.isObjectLiteralExpression(defaults)) {
          for (const p of defaults.properties) if (p.name) withDefaults.add(p.name.getText(sf));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const inspect = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (callee === 'defineProps') {
        const typeArg = node.typeArguments?.[0];
        const arg = node.arguments[0];
        if (typeArg) info.props.push(...propsFromType(typeArg, sf, types, withDefaults));
        else if (arg && ts.isObjectLiteralExpression(arg))
          info.props.push(...propsFromRuntimeObject(arg, sf));
        else if (arg && ts.isArrayLiteralExpression(arg))
          info.props.push(
            ...stringsOf(arg).map((name) => ({
              name,
              typeKind: 'unknown' as const,
              required: false,
            })),
          );
      } else if (callee === 'defineEmits') {
        const typeArg = node.typeArguments?.[0];
        const arg = node.arguments[0];
        if (typeArg) info.emits.push(...emitsFromType(typeArg, sf));
        else if (arg && ts.isArrayLiteralExpression(arg)) info.emits.push(...stringsOf(arg));
        else if (arg && ts.isObjectLiteralExpression(arg))
          info.emits.push(
            ...arg.properties
              .map((p) => p.name?.getText(sf).replace(/^['"]|['"]$/g, '') ?? '')
              .filter(Boolean),
          );
      }
    }
    // Options API: export default { props, emits } / defineComponent({ props, emits })
    if (ts.isExportAssignment(node)) {
      let object: ts.Expression | undefined = node.expression;
      if (ts.isCallExpression(object) && object.arguments[0]) object = object.arguments[0];
      if (object && ts.isObjectLiteralExpression(object)) {
        for (const property of object.properties) {
          if (!ts.isPropertyAssignment(property)) continue;
          const key = property.name.getText(sf);
          const value = property.initializer;
          if (key === 'props' && ts.isObjectLiteralExpression(value))
            info.props.push(...propsFromRuntimeObject(value, sf));
          else if (key === 'props' && ts.isArrayLiteralExpression(value))
            info.props.push(
              ...stringsOf(value).map((name) => ({
                name,
                typeKind: 'unknown' as const,
                required: false,
              })),
            );
          else if (key === 'emits' && ts.isArrayLiteralExpression(value))
            info.emits.push(...stringsOf(value));
          else if (key === 'emits' && ts.isObjectLiteralExpression(value))
            info.emits.push(
              ...value.properties
                .map((p) => p.name?.getText(sf).replace(/^['"]|['"]$/g, '') ?? '')
                .filter(Boolean),
            );
        }
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(sf);

  if (template) {
    const slots = new Set<string>();
    for (const match of template.matchAll(/<slot\b([^>]*?)\/?>/gi)) {
      const nameMatch = /\bname\s*=\s*["']([^"']+)["']/.exec(match[1] ?? '');
      slots.add(nameMatch?.[1] ?? 'default');
    }
    info.slots = [...slots];
  }
  return info;
}
