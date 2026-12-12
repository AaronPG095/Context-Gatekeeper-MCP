import { posix } from 'node:path';
import type Parser from 'web-tree-sitter';
import type { SymbolRefInput } from '../store/symbols.js';

type Node = Parser.SyntaxNode;
type Space = 'type' | 'value';
type ImportBinding = { source: string; name: string; members?: string[] };
export type TypeScriptTarget = number | (ImportBinding & { space: Space });
type Binding = number | ImportBinding | null;
type ExportEntry = { name: string; space: Space; target: TypeScriptTarget | null };
export interface TypeScriptExports {
  named: ExportEntry[];
  stars: Array<{ source: string; typeOnly: boolean }>;
  imports?: string[];
  staticMethods?: Array<[classOffset: number, methods: Array<[name: string, methodOffset: number]>]>;
}

interface Scope {
  parent?: Scope;
  hoistsVar: boolean;
  type: Map<string, Binding>;
  value: Map<string, Binding>;
}

const SPACES = ['type', 'value'] as const;
const TYPE_DECLARATIONS = new Set(['interface_declaration', 'type_alias_declaration']);
const VALUE_DECLARATIONS = new Set([
  'function_declaration', 'generator_function_declaration', 'function_signature',
]);
const DUAL_DECLARATIONS = new Set([
  'class_declaration', 'abstract_class_declaration', 'enum_declaration', 'internal_module',
]);
const CLASS_DECLARATIONS = new Set(['class_declaration', 'abstract_class_declaration']);
const FUNCTION_SCOPES = new Set([
  ...VALUE_DECLARATIONS, 'function_expression', 'generator_function', 'arrow_function',
  'method_definition', 'method_signature', 'abstract_method_signature', 'function_type',
  'constructor_type', 'call_signature', 'construct_signature',
]);
const BLOCK_SCOPES = new Set([
  ...TYPE_DECLARATIONS, ...DUAL_DECLARATIONS, 'class', 'statement_block', 'switch_body',
  'catch_clause', 'for_statement', 'for_in_statement', 'index_signature', 'class_static_block',
]);

export function defaultExportKind(nodeType: string): 'function' | 'class' | undefined {
  if (nodeType === 'class') return 'class';
  if (['function_expression', 'generator_function', 'arrow_function'].includes(nodeType)) return 'function';
}

export function isTypeScript(lang: string | undefined): boolean {
  return lang === 'typescript' || lang === 'tsx';
}

function scope(parent?: Scope, hoistsVar = false): Scope {
  return { parent, hoistsVar, type: new Map(), value: new Map() };
}

const field = (node: Node, name: string) => node.childForFieldName(name);
const hasToken = (node: Node, token: string) => node.children.some((child) => child.type === token);

function bindingName(node: Node): string {
  return node.text.replace(/\\u(?:\{([\da-fA-F]+)\}|([\da-fA-F]{4}))/g, (escape, braced, fixed) => {
    const codePoint = Number.parseInt(braced ?? fixed, 16);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : escape;
  });
}

function moduleSource(node: Node): string {
  const source = field(node, 'source');
  const fragment = source?.namedChildren;
  // Only plain module specifiers participate in relative resolution.
  return fragment?.length === 1 && fragment[0].type === 'string_fragment' ? fragment[0].text : '';
}

export function extractModuleImports(root: Node): string[] {
  return root.namedChildren
    .filter((node) => node.type === 'import_statement' || node.type === 'export_statement')
    .map(moduleSource)
    .filter(Boolean);
}

function declare(bindings: Scope, space: Space, name: Node, binding: Binding): void {
  const table = bindings[space];
  const key = bindingName(name);
  table.set(key, table.has(key) ? null : binding);
}

function lookup(bindings: Scope, space: Space, name: string): Binding | undefined {
  for (let current: Scope | undefined = bindings; current; current = current.parent) {
    if (current[space].has(name)) return current[space].get(name);
  }
}

function target(binding: Binding | undefined, space: Space): TypeScriptTarget | null {
  if (typeof binding === 'number') return binding;
  return binding ? { ...binding, space } : null;
}

function declarationSpaces(node: Node): readonly Space[] {
  if (TYPE_DECLARATIONS.has(node.type)) return ['type'];
  if (VALUE_DECLARATIONS.has(node.type) || node.type === 'variable_declarator') return ['value'];
  return DUAL_DECLARATIONS.has(node.type) ? SPACES : [];
}

function* patternNames(node: Node | null): Generator<Node> {
  if (!node) return;
  switch (node.type) {
    case 'identifier':
    case 'shorthand_property_identifier_pattern':
      yield node;
      return;
    case 'pair_pattern':
      yield* patternNames(field(node, 'value'));
      return;
    case 'assignment_pattern':
    case 'object_assignment_pattern':
      yield* patternNames(field(node, 'left'));
      return;
    case 'object_pattern':
    case 'array_pattern':
    case 'rest_pattern':
    case 'formal_parameters':
      for (const child of node.namedChildren) yield* patternNames(child);
  }
}

function addImports(node: Node, bindings: Scope): void {
  const clause = node.namedChildren.find((child) => child.type === 'import_clause');
  const source = moduleSource(node);
  const typeOnly = hasToken(node, 'type');
  for (const entry of clause?.namedChildren ?? []) {
    if (entry.type === 'identifier' || entry.type === 'namespace_import') {
      const local = entry.type === 'identifier' ? entry : entry.lastNamedChild;
      if (!local) continue;
      const binding = { source, name: entry.type === 'identifier' ? 'default' : '' };
      declare(bindings, 'type', local, binding);
      if (!typeOnly) declare(bindings, 'value', local, binding);
    } else if (entry.type === 'named_imports') {
      for (const specifier of entry.namedChildren) {
        const name = field(specifier, 'name');
        if (!name) continue;
        const local = field(specifier, 'alias') ?? name;
        const binding = { source, name: bindingName(name) };
        declare(bindings, 'type', local, binding);
        if (!typeOnly && !hasToken(specifier, 'type')) declare(bindings, 'value', local, binding);
      }
    }
  }
  // Import-equals declarations still shadow names even though their targets are unsupported.
  const equals = node.namedChildren.find((child) => child.type === 'import_require_clause');
  if (equals?.firstNamedChild) {
    for (const space of SPACES) declare(bindings, space, equals.firstNamedChild, null);
  }
}

function collectExports(root: Node, bindings: Scope): TypeScriptExports {
  const named: ExportEntry[] = [];
  const stars: TypeScriptExports['stars'] = [];
  for (const node of root.namedChildren) {
    if (node.type !== 'export_statement') continue;
    const source = moduleSource(node);
    const from = field(node, 'source') !== null;
    const typeOnly = hasToken(node, 'type') ||
      node.namedChildren.some((child) => child.type === 'ERROR' && child.text === 'type');
    const isDefault = hasToken(node, 'default');
    const clause = node.namedChildren.find((child) => child.type === 'export_clause');
    const namespace = node.namedChildren.find((child) => child.type === 'namespace_export');
    let declaration = field(node, 'declaration');
    if (declaration?.type === 'ambient_declaration') declaration = declaration.firstNamedChild;
    if (clause) {
      for (const specifier of clause.namedChildren) {
        const imported = field(specifier, 'name');
        if (!imported) continue;
        const name = bindingName(imported);
        for (const space of SPACES) {
          if (space === 'value' && (typeOnly || hasToken(specifier, 'type'))) continue;
          const binding = from ? { source, name } : lookup(bindings, space, name);
          if (!from && binding === undefined) continue;
          named.push({
            name: bindingName(field(specifier, 'alias') ?? imported), space, target: target(binding, space),
          });
        }
      }
    } else if (namespace?.lastNamedChild) {
      const name = bindingName(namespace.lastNamedChild);
      for (const space of SPACES) {
        if (space !== 'value' || !typeOnly) named.push({ name, space, target: { source, name: '', space } });
      }
    } else if (from && hasToken(node, '*')) {
      stars.push({ source, typeOnly });
    } else if (declaration) {
      const declarations = ['lexical_declaration', 'variable_declaration'].includes(declaration.type)
        ? declaration.namedChildren : [declaration];
      for (const item of declarations) {
        const declared = field(item, 'name');
        const names = declared?.type === 'type_identifier' ? [declared] : patternNames(declared);
        for (const identifier of names) {
          const name = bindingName(identifier);
          for (const space of declarationSpaces(item)) {
            named.push({
              name: isDefault ? 'default' : name,
              space,
              target: target(lookup(bindings, space, name), space),
            });
          }
        }
      }
    } else if (isDefault) {
      const value = field(node, 'value');
      if (value) {
        const kind = defaultExportKind(value.type);
        for (const space of SPACES) {
          const binding = value.type === 'identifier' ? lookup(bindings, space, bindingName(value))
            : kind === 'class' || (kind === 'function' && space === 'value') ? value.startIndex : null;
          named.push({ name: 'default', space, target: target(binding, space) });
        }
      }
    }
  }
  return { named, stars, imports: extractModuleImports(root) };
}

function referenceSite(node: Node): { site: Node; space: Space; call?: boolean } | undefined {
  let site: Node | null;
  switch (node.type) {
    case 'call_expression':
    case 'new_expression':
      site = field(node, node.type === 'call_expression' ? 'function' : 'constructor');
      return site ? { site, space: 'value', call: true } : undefined;
    case 'jsx_opening_element':
    case 'jsx_self_closing_element':
      site = field(node, 'name');
      if (site?.type === 'identifier' && !/^[A-Z]/.test(site.text)) return;
      break;
    case 'extends_clause': site = field(node, 'value'); break;
    case 'type_query': site = node.firstNamedChild; break;
    case 'type_identifier':
      if (node.parent?.type === 'nested_type_identifier' || node.parent?.type === 'infer_type') return;
      if (node.parent && field(node.parent, 'name')?.equals(node) &&
          node.parent.type !== 'generic_type') return;
      return { site: node, space: 'type' };
    case 'nested_type_identifier': return { site: node, space: 'type' };
    default: return;
  }
  if (site) return { site, space: 'value' };
}

function resolveSite(
  site: Node, space: Space, bindings: Scope,
  staticMethods: ReadonlyMap<number, ReadonlyMap<string, number>>,
) {
  const members: string[] = [];
  while (true) {
    if (site.type === 'parenthesized_expression' || site.type === 'non_null_expression') {
      if (!site.firstNamedChild) return;
      site = site.firstNamedChild;
      continue;
    }
    if (!['member_expression', 'nested_type_identifier', 'nested_identifier'].includes(site.type)) break;
    const object = field(site, 'object') ?? field(site, 'module');
    const property = field(site, 'property') ?? field(site, 'name');
    if (!object || !property) return;
    members.unshift(bindingName(property));
    site = object;
  }
  if (site.type === 'identifier' || site.type === 'type_identifier') {
    const binding = lookup(bindings, space, bindingName(site));
    if (!members.length) return { name: site.text, resolved: target(binding, space) };
    if (typeof binding === 'number' && space === 'value' && members.length === 1) {
      return { name: members[0], resolved: staticMethods.get(binding)?.get(members[0]) ?? null };
    }
    if (binding && typeof binding === 'object') {
      return { name: members[members.length - 1], resolved: { ...binding, space, members } };
    }
  }
}

/** Match static call, constructor, JSX and type sites to lexical bindings before deleting the AST. */
export function extractTypeScriptBindings(root: Node, lines: string[], refs: SymbolRefInput[]): TypeScriptExports {
  const moduleScope = scope(undefined, true);
  const staticMethods = new Map<number, Map<string, number>>();
  const pending: Array<{ site: Node; space: Space; call?: boolean; bindings: Scope }> = [];
  const visit = (node: Node, outer: Scope) => {
    const name = field(node, 'name');
    const spaces = declarationSpaces(node);
    const defaultClass = node.type === 'class' && node.parent?.type === 'export_statement' &&
      field(node.parent, 'value')?.equals(node) && hasToken(node.parent, 'default');
    const classOffset = defaultClass ? node.startIndex
      : CLASS_DECLARATIONS.has(node.type) ? name?.startIndex : undefined;
    if (classOffset !== undefined) {
      const methods = new Map<string, number>();
      const seen = new Set<string>();
      for (const member of field(node, 'body')?.namedChildren ?? []) {
        const memberName = field(member, 'name') ?? field(member, 'property');
        if (memberName?.type !== 'property_identifier' || !hasToken(member, 'static') ||
            member.type === 'method_signature') continue;
        const key = bindingName(memberName);
        if (seen.has(key)) methods.delete(key);
        else if (member.type === 'method_definition' && !hasToken(member, 'get') && !hasToken(member, 'set')) {
          methods.set(key, memberName.startIndex);
        }
        seen.add(key);
      }
      if (methods.size) staticMethods.set(classOffset, methods);
    }
    if (name && node.type !== 'variable_declarator') {
      for (const space of spaces) declare(outer, space, name, name.startIndex);
    }
    const hoistsVar = node.type === 'class_static_block' || node.type === 'internal_module' ||
      (node.type === 'statement_block' && node.parent !== null && FUNCTION_SCOPES.has(node.parent.type));
    const bindings = FUNCTION_SCOPES.has(node.type) || BLOCK_SCOPES.has(node.type)
      ? scope(outer, hoistsVar) : outer;
    if (name && ['function_expression', 'generator_function', 'class'].includes(node.type)) {
      declare(bindings, 'value', name, classOffset ?? null);
      if (node.type === 'class') declare(bindings, 'type', name, null);
    }
    if (node.type === 'variable_declarator' || node.type === 'for_in_statement' && field(node, 'kind')) {
      const kind = field(node, 'kind') ?? (node.parent && field(node.parent, 'kind'));
      let owner = bindings;
      if (kind?.text === 'var' || node.parent?.type === 'variable_declaration') {
        while (owner.parent && !owner.hoistsVar) owner = owner.parent;
      }
      for (const local of patternNames(name ?? field(node, 'left'))) {
        declare(owner, 'value', local, local.startIndex);
      }
    }
    if (node.type === 'required_parameter' || node.type === 'optional_parameter' || node.type === 'catch_clause' ||
        node.type === 'arrow_function' || node.type === 'formal_parameters') {
      const parameter = node.type === 'formal_parameters' ? node : field(node, 'pattern') ?? field(node, 'parameter');
      for (const local of patternNames(parameter)) {
        declare(bindings, 'value', local, null);
      }
    }
    if (name && ['type_parameter', 'mapped_type_clause'].includes(node.type)) {
      declare(bindings, 'type', name, null);
    }
    if (node.type === 'import_statement') addImports(node, bindings);
    if (node.type === 'import_alias' && node.firstNamedChild) {
      for (const space of SPACES) declare(bindings, space, node.firstNamedChild, null);
    }
    const ref = referenceSite(node);
    if (ref) pending.push({ ...ref, bindings });

    // Inferred names are visible in the true branch of the conditional.
    const consequence = node.type === 'conditional_type' ? field(node, 'consequence') : null;
    const inferred = consequence ? scope(bindings) : bindings;
    const declareInferred = (part: Node) => {
      if (part.type === 'infer_type' && part.firstNamedChild) {
        declare(inferred, 'type', part.firstNamedChild, null);
      } else if (part.type !== 'conditional_type') {
        for (const child of part.namedChildren) declareInferred(child);
      }
    };
    const constraint = consequence && field(node, 'right');
    if (constraint) declareInferred(constraint);
    for (const child of node.namedChildren) {
      visit(child, child.equals(consequence ?? node) ? inferred : bindings);
    }
  };
  visit(root, moduleScope);

  const keyOf = (name: string, line: number, col: number) => JSON.stringify([name, line, col]);
  const bySite = new Map(refs.map((ref) => [keyOf(ref.symbolName, ref.lineNo, ref.colNo), ref]));
  for (const { site, space, call, bindings } of pending) {
    const reference = resolveSite(site, space, bindings, staticMethods);
    if (!reference || reference.resolved === null) continue;
    const lineNo = site.startPosition.row + 1;
    const colNo = site.startPosition.column + 1;
    const key = keyOf(reference.name, lineNo, colNo);
    let ref = bySite.get(key);
    if (!ref) {
      ref = {
        symbolName: reference.name, lineNo, colNo, scopedOnly: true,
        snippet: (lines[lineNo - 1] ?? '').trim().slice(0, 160),
      };
      refs.push(ref);
      bySite.set(key, ref);
    }
    ref.bindingTarget = reference.resolved;
    ref.bindingOffset = site.startIndex;
    if (call) ref.callOffset = site.startIndex;
  }
  const exports = collectExports(root, moduleScope);
  if (staticMethods.size) {
    exports.staticMethods = [...staticMethods].map(([offset, methods]) => [offset, [...methods]]);
  }
  return exports;
}

export interface IndexedModule {
  exports: TypeScriptExports;
  declarations: ReadonlyMap<number, number>;
}

const UNKNOWN = Symbol('unresolved export');
// A string represents the indexed path of a namespace export.
type Resolution = number | string | typeof UNKNOWN | undefined;

/** Resolve relative modules against the indexed snapshot, including Node-style JS specifiers. */
export function createRelativeModuleResolver(typedPaths: ReadonlySet<string>, indexedPaths: ReadonlySet<string>) {
  return (from: string, source: string, preferExact = false): string[] => {
    if (!/^\.\.?\//.test(source)) return [];
    const path = posix.join(posix.dirname(from), source);
    if (preferExact && indexedPaths.has(path)) return [path];
    const extension = posix.extname(path);
    if (extension === '.mjs' || extension === '.cjs') {
      const source = path.slice(0, -4) + (extension === '.mjs' ? '.mts' : '.cts');
      return [source, path].filter((p) => indexedPaths.has(p));
    }
    const files = (base: string) => ['.ts', '.tsx', '.d.ts', '.js', '.jsx']
      .map((ext) => base + ext).filter((p) => indexedPaths.has(p));
    if (extension === '.js' || extension === '.jsx') {
      return [...files(path.slice(0, -extension.length)).filter((p) => /\.tsx?$/.test(p) && typedPaths.has(p)),
        ...[path].filter((p) => indexedPaths.has(p))];
    }
    if (indexedPaths.has(path)) return [path];
    const direct = files(path);
    return direct.length ? direct : files(posix.join(path, 'index'));
  };
}

export function createTypeScriptResolver(
  modules: Map<string, IndexedModule>, indexedPaths: ReadonlySet<string>,
  candidates = createRelativeModuleResolver(new Set(modules.keys()), indexedPaths),
) {
  const staticMethods = new Map<number, Map<string, number>>();
  for (const { exports, declarations } of modules.values()) {
    for (const [offset, entries] of exports.staticMethods ?? []) {
      const classId = declarations.get(offset);
      if (classId === undefined) continue;
      const methods = new Map<string, number>();
      for (const [name, methodOffset] of entries) {
        const methodId = declarations.get(methodOffset);
        if (methodId !== undefined) methods.set(name, methodId);
      }
      staticMethods.set(classId, methods);
    }
  }

  function resolve(from: string, binding: TypeScriptTarget, stack: Set<string>): Resolution {
    if (typeof binding === 'number') return modules.get(from)?.declarations.get(binding) ?? UNKNOWN;
    const paths = candidates(from, binding.source);
    if (paths.length !== 1) return UNKNOWN;
    const path = paths[0];
    if (!modules.has(path)) return UNKNOWN;
    let result: Resolution = binding.name ? resolveExport(path, binding.name, binding.space, stack) : path;
    for (const member of binding.members ?? []) {
      if (typeof result === 'string') result = resolveExport(result, member, binding.space, stack);
      else if (typeof result === 'number' && binding.space === 'value') {
        result = staticMethods.get(result)?.get(member) ?? UNKNOWN;
      } else return UNKNOWN;
    }
    return result;
  }

  const namedExports = new Map<string, Map<string, TypeScriptTarget | null>>();
  const exportKey = (name: string, space: Space) => `${space}:${name}`;
  for (const [path, module] of modules) {
    const names = new Map<string, TypeScriptTarget | null>();
    for (const entry of module.exports.named) {
      const key = exportKey(entry.name, entry.space);
      names.set(key, names.has(key) ? null : entry.target);
    }
    namedExports.set(path, names);
  }

  function resolveExport(path: string, name: string, space: Space, stack: Set<string>): Resolution {
    const slot = exportKey(name, space);
    const key = JSON.stringify([path, slot]);
    if (stack.has(key)) return undefined;
    stack.add(key);
    try {
      const explicit = namedExports.get(path)?.get(slot);
      if (explicit !== undefined) return explicit === null ? UNKNOWN : resolve(path, explicit, stack);
      if (name === 'default') return undefined;
      let result: Resolution;
      for (const star of modules.get(path)?.exports.stars ?? []) {
        if (star.typeOnly && space === 'value') continue;
        const next = resolve(path, { name, space, source: star.source }, stack);
        if (next === UNKNOWN || (result !== undefined && next !== undefined && result !== next)) return UNKNOWN;
        result ??= next;
      }
      return result;
    } finally {
      stack.delete(key);
    }
  }

  const cache = new Map<string, number | null>();
  return (from: string, binding: TypeScriptTarget): number | null => {
    if (typeof binding === 'number') return modules.get(from)?.declarations.get(binding) ?? null;
    const key = JSON.stringify([from, binding.source, binding.name, binding.space, binding.members]);
    if (!cache.has(key)) {
      const resolved = resolve(from, binding, new Set());
      cache.set(key, typeof resolved === 'number' ? resolved : null);
    }
    return cache.get(key) ?? null;
  };
}
