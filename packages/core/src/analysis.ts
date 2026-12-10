/**
 * Language-level description of a source module. It is produced by the generator's analyzer and
 * consumed by adapters; it contains no framework-specific knowledge.
 */

export type TypeKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'bigint'
  | 'null'
  | 'undefined'
  | 'void'
  | 'array'
  | 'tuple'
  | 'object'
  | 'function'
  | 'promise'
  | 'date'
  | 'map'
  | 'set'
  | 'union'
  | 'literal'
  | 'reference'
  | 'any'
  | 'unknown'
  | 'never';

export interface DecoratorInfo {
  name: string;
  /** Raw source text of the decorator arguments, e.g. `'users'`. */
  args: string[];
}

export interface ParamInfo {
  name: string;
  /** Source text of the type annotation, when present. */
  type?: string;
  typeKind: TypeKind;
  optional: boolean;
  rest: boolean;
  /** Source text of the default value, when present. */
  defaultText?: string;
  /** Destructured parameter keys, when the parameter is an object pattern. */
  destructured?: string[];
  decorators: DecoratorInfo[];
  /** Constructor parameter properties (`private readonly foo: Foo`). */
  parameterProperty?: boolean;
}

export interface ThrowInfo {
  /** Text of the thrown expression, e.g. `new ValidationError('bad')`. */
  expression: string;
  /** Text of the condition guarding the throw, if it is directly inside an `if`. */
  condition?: string;
  line: number;
}

/** One `if` condition on the way to a statement; `negate` is true inside the `else` branch. */
export interface PathCondition {
  expression: string;
  negate: boolean;
}

/**
 * A `throw` or `return` statement together with the conditions that must hold to reach it. The test
 * generator solves these conditions to build inputs that exercise each exit.
 */
export interface ExitPoint {
  kind: 'throw' | 'return';
  /** Source text of the thrown / returned expression (empty for a bare `return;`). */
  expression: string;
  /** Enclosing `if` conditions, outermost first. */
  path: PathCondition[];
  line: number;
  /** Inside a loop, `switch` or `try`, where reachability cannot be decided statically. */
  uncertain: boolean;
}

/** A parameter that is dereferenced (`param.x`) unconditionally without any null check. */
export interface NullDeref {
  param: string;
  line: number;
}

export type ReturnKind = TypeKind | 'jsx' | 'mixed' | 'none';

/**
 * Kinds of external side effects a function performs directly. Generated tests never call such
 * functions with made-up input, because that could hit the network, the disk or the process.
 */
export type SideEffectKind = 'network' | 'filesystem' | 'process';

export interface FunctionInfo {
  name: string;
  isAsync: boolean;
  isGenerator: boolean;
  isArrow: boolean;
  params: ParamInfo[];
  /** Source text of the declared return type. */
  returnType?: string;
  /** Best-effort kind of the return value (declared or inferred from return statements). */
  returnKind: ReturnKind;
  throws: ThrowInfo[];
  /** Every direct `throw` and `return` with the conditions leading to it, in source order. */
  exits: ExitPoint[];
  /** Parameters that are reassigned, mutated or shadowed in the body (static evaluation cannot trust them). */
  unstableParams: string[];
  /** Parameters dereferenced on every path with no null/undefined check (they throw `TypeError` for null). */
  nullDerefs: NullDeref[];
  /** Uses randomness, the clock or similar, so repeated calls may legitimately differ. */
  nondeterministic: boolean;
  awaitsCount: number;
  /** Direct network / filesystem / process side effects (see {@link SideEffectKind}). */
  sideEffects: SideEffectKind[];
  usesJsx: boolean;
  /** Names of `this.x.y()` style collaborators and imported identifiers called inside the body. */
  calls: string[];
  /** Members accessed on `this`, e.g. `userRepository.findOne` from `this.userRepository.findOne()`. */
  thisCalls: Array<{ target: string; method: string }>;
  /** Hooks (`useX`) called inside the body. */
  hooksCalled: string[];
  /** Property names read from parameters, e.g. `req.body.email` -> `{ param: 'req', path: ['body','email'] }`. */
  propertyReads: Array<{ param: string; path: string[] }>;
  /** Names of functions invoked on a parameter, e.g. `res.status(...)` -> `res.status`. */
  parameterCalls: string[];
  docComment?: string;
  line: number;
}

export interface MethodInfo extends FunctionInfo {
  isStatic: boolean;
  visibility: 'public' | 'protected' | 'private';
  decorators: DecoratorInfo[];
  kind: 'method' | 'getter' | 'setter' | 'constructor';
}

export interface ClassInfo {
  name: string;
  extendsName?: string;
  implementsNames: string[];
  decorators: DecoratorInfo[];
  constructorParams: ParamInfo[];
  methods: MethodInfo[];
  properties: Array<{ name: string; type?: string; decorators: DecoratorInfo[] }>;
  isAbstract: boolean;
  docComment?: string;
  line: number;
}

export interface TypeMember {
  name: string;
  type: string;
  optional: boolean;
  typeKind: TypeKind;
}

/** An interface or object type alias declared in the module. */
export interface TypeDeclaration {
  name: string;
  members: TypeMember[];
  /** False when the declaration extends other types (members are then only partially known). */
  complete: boolean;
  /** Source text of the aliased type for non-object aliases, e.g. `'a' | 'b'`. */
  aliasText?: string;
}

export type ExportedSymbol =
  | { kind: 'function'; exportName: string; isDefault: boolean; info: FunctionInfo }
  | { kind: 'class'; exportName: string; isDefault: boolean; info: ClassInfo }
  | {
      kind: 'variable';
      exportName: string;
      isDefault: boolean;
      name: string;
      valueText?: string;
      type?: string;
      line: number;
    };

export interface ImportInfo {
  /** Module specifier as written. */
  from: string;
  defaultName?: string;
  namespaceName?: string;
  named: Array<{ name: string; alias?: string }>;
  typeOnly: boolean;
}

export type SourceLanguage = 'ts' | 'tsx' | 'js' | 'jsx' | 'vue';

export interface VueComponentInfo {
  name: string;
  props: Array<{ name: string; type?: string; typeKind: TypeKind; required: boolean }>;
  emits: string[];
  slots: string[];
  usesScriptSetup: boolean;
  /** True when the SFC has a `<template>` section. */
  hasTemplate: boolean;
}

export interface ModuleAnalysis {
  /** Absolute path of the analysed file. */
  filePath: string;
  /** Project-relative POSIX path. */
  relPath: string;
  language: SourceLanguage;
  /** Top-of-file directives such as `use client` or `use server`. */
  directives: string[];
  imports: ImportInfo[];
  exports: ExportedSymbol[];
  types: TypeDeclaration[];
  /** Present for `.vue` single file components. */
  vue?: VueComponentInfo;
  /** Raw source text. */
  source: string;
  /** Non-fatal analysis problems (e.g. syntax errors in part of the file). */
  diagnostics: string[];
}
