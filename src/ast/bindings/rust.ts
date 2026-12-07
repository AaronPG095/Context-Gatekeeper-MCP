import { posix } from 'node:path';
import {
  bind, collectBindings, field, scope, simplePath, staticResolver, visible,
  type Lookup, type Node, type Scope,
} from './static.js';

const TYPES = new Set(['struct_item', 'enum_item', 'union_item', 'trait_item', 'type_item', 'associated_type']);
const DECLARATIONS = new Set([...TYPES, 'function_item', 'function_signature_item', 'const_item',
  'static_item', 'macro_definition', 'mod_item']);
const pathParts = (node: Node | null) => simplePath(node, /\s*::\s*/)?.map((part) => part.replace(/^r#/, ''));

interface RustScope {
  owner: Scope<Lookup>;
  modules: string[];
  container: string[];
  selfType?: string[];
  implType?: Node;
  inFunction?: boolean;
}

function addUse(node: Node, prefix: string[], context: RustScope, wildcard: Lookup[]): void {
  if (node.type === 'use_list' || node.type === 'scoped_use_list') {
    const path = field(node, 'path');
    const parts = path ? pathParts(path) : [];
    if (!parts) return;
    for (const child of (field(node, 'list') ?? node).namedChildren) addUse(child, [...prefix, ...parts], context, wildcard);
    return;
  }
  const isWildcard = node.type === 'use_wildcard';
  const path = isWildcard ? node.firstNamedChild : field(node, 'path') && node.type === 'use_as_clause'
    ? field(node, 'path') : node;
  const parts = path ? pathParts(path) : [];
  if (!parts) return;
  const names = [...prefix, ...(path?.type === 'self' && prefix.length ? [] : parts)];
  const lookup = rustLookup(names, context.modules, 'root');
  if (!lookup) return;
  if (isWildcard) wildcard.push(lookup);
  else {
    const local = field(node, 'alias')?.text.replace(/^r#/, '') ?? names.at(-1);
    if (local && local !== '_') bind(context.owner, local, lookup);
  }
}

function rustLookup(parts: string[], modules: string[], fallback: 'root' | 'module'): Lookup | undefined {
  const names = [...parts];
  if (names[0] === 'crate') return { source: '', names: names.slice(1) };
  if (names[0] === 'self') return { source: 'module', names: [...modules, ...names.slice(1)] };
  if (names[0] === 'super') {
    let up = 0;
    while (names[up] === 'super') up += 1;
    return { source: `up:${up}`, names: [...modules, '', ...names.slice(up)] };
  }
  return fallback === 'root' ? { source: '', names } : { source: 'module', names: [...modules, ...names] };
}

function implOwner(context: RustScope): Lookup | undefined {
  const type = context.implType;
  const path = pathParts(type?.type === 'generic_type' ? field(type, 'type') : type ?? null);
  if (!type || !path) return;
  const binding = visible(context.owner, path[0], type.startIndex);
  if (binding === null) return;
  return binding ? { ...binding, names: [...binding.names, ...path.slice(1)] }
    : rustLookup(path, context.modules, 'module');
}

function patternNames(node: Node | null): Node[] {
  if (!node) return [];
  if (node.type === 'identifier' || node.type === 'shorthand_field_identifier') return [node];
  if (node.type === 'field_pattern') return patternNames(field(node, 'pattern') ?? field(node, 'name'));
  if (node.type.endsWith('_pattern')) {
    const type = field(node, 'type');
    return node.namedChildren.filter((child) => !child.equals(type ?? node)).flatMap(patternNames);
  }
  return [];
}

export const rustBindingResolver = staticResolver('rust', (root, lines, refs, symbols) => {
  const collector = collectBindings(lines, refs, symbols);
  const externalModules: string[][] = [];
  const associated: Array<{ name: Node; declared: string; type: boolean; context: RustScope }> = [];
  const pending: Array<{ site: Node; context: RustScope; typeOnly: boolean }> = [];
  const wildcards = new Map<Scope<Lookup>, Lookup[]>();
  const visit = (node: Node, outer: RustScope) => {
    let context = node.type === 'block' ? { ...outer, owner: scope(outer.owner) } : outer;
    const name = field(node, 'name');
    const body = field(node, 'body');
    const declared = name?.text.replace(/^r#/, '');
    if (name && declared && DECLARATIONS.has(node.type)) {
      if (outer.inFunction) bind(outer.owner, declared, null);
      else if (outer.implType) associated.push({ name, declared, type: TYPES.has(node.type), context: outer });
      else collector.declare(name, [...outer.container, declared], TYPES.has(node.type));
    }

    if (node.type === 'use_declaration') {
      const argument = field(node, 'argument');
      if (argument) {
        const imports = wildcards.get(context.owner) ?? [];
        addUse(argument, [], context, imports);
        wildcards.set(context.owner, imports);
      }
      return;
    }
    if (node.type === 'mod_item' && declared && body) {
      const modules = [...context.modules, declared];
      visit(body, { owner: scope(), modules, container: modules });
      return;
    }
    if (node.type === 'mod_item' && declared && !outer.inFunction) {
      externalModules.push([...context.modules, declared]);
    }
    if (node.type === 'impl_item' && field(node, 'type')) {
      context = { ...context, implType: field(node, 'type')! };
    } else if (node.type === 'trait_item' && declared) {
      const container = [...context.modules, declared];
      context = { ...context, container, selfType: container };
    }
    if (node.type === 'let_declaration') {
      for (const local of patternNames(field(node, 'pattern'))) bind(context.owner, local.text.replace(/^r#/, ''), null, node.endIndex);
    }
    if (node.type === 'for_expression' || node.type === 'match_arm' || node.type === 'closure_expression') {
      const inner = { ...context, owner: scope(context.owner) };
      for (const local of patternNames(field(node, 'pattern'))) bind(inner.owner, local.text, null);
      for (const param of field(node, 'parameters')?.namedChildren ?? []) {
        for (const local of patternNames(field(param, 'pattern') ?? param)) bind(inner.owner, local.text, null);
      }
      const value = field(node, 'value');
      for (const child of node.namedChildren) visit(child, child.equals(value ?? node) && node.type === 'for_expression' ? context : inner);
      return;
    }

    let site: Node | null = null;
    let typeOnly = false;
    if (node.type === 'call_expression' || node.type === 'macro_invocation') {
      site = field(node, 'function') ?? field(node, 'macro');
      if (site?.type === 'generic_function') site = field(site, 'function');
    } else if (node.type === 'struct_expression') {
      site = name;
      typeOnly = true;
    } else if (node.type === 'scoped_type_identifier' ||
      node.type === 'type_identifier' && node.parent && !['scoped_type_identifier', 'scoped_identifier'].includes(node.parent.type) &&
      !field(node.parent, 'name')?.equals(node)) {
      site = node;
      typeOnly = true;
    }
    if (site) pending.push({ site, context, typeOnly });

    if ((node.type === 'function_item' || node.type === 'function_signature_item') && body) {
      const inner = { ...context, owner: scope(context.owner), inFunction: true };
      for (const parameter of field(node, 'parameters')?.namedChildren ?? []) {
        for (const local of patternNames(field(parameter, 'pattern'))) bind(inner.owner, local.text, null);
      }
      for (const child of node.namedChildren) visit(child, child.equals(body) ? inner : context);
      return;
    }
    for (const child of node.namedChildren) visit(child, context);
  };
  visit(root, { owner: scope(), modules: [], container: [] });
  for (const { name, declared, type, context } of associated) {
    const owner = implOwner(context);
    if (owner) collector.declare(name, [...owner.names, declared], type, owner.source);
  }
  for (const { site, context, typeOnly } of pending) {
    const parts = pathParts(site);
    if (!parts) continue;
    const binding = visible(context.owner, parts[0], site.startIndex);
    if (binding === null) continue;
    const self = parts[0] === 'Self' ? implOwner(context) ??
      (context.selfType && { source: 'module', names: context.selfType }) : undefined;
    const imported = binding ?? self;
    const lookup = imported ? { ...imported, names: [...imported.names, ...parts.slice(1)] }
      : rustLookup(parts, context.modules, 'module');
    if (!lookup) continue;
    const globs: Lookup[] = [];
    if (!imported && lookup.source === 'module' && parts[0] !== 'self') {
      for (let owner: Scope<Lookup> | undefined = context.owner; owner; owner = owner.parent) {
        for (const entry of wildcards.get(owner) ?? []) globs.push({ ...entry, names: [...entry.names, ...parts] });
      }
    }
    collector.reference(site, field(site, 'name') ?? site, parts.at(-1)!, { tiers: [[lookup], globs], space: typeOnly ? 'type' : undefined }, !typeOnly);
  }
  return { entries: collector.entries, externalModules };
}, (files) => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const locations = new Map<string, Array<{ root: string; parts: string[] }>>();
  function add(file: string, root: string, parts: string[], directory: string) {
    const data = byPath.get(file);
    if (!data) return;
    const aliases = locations.get(file) ?? [];
    if (aliases.some((location) => location.root === root && location.parts.join('/') === parts.join('/'))) return;
    locations.set(file, [...aliases, { root, parts }]);
    for (const module of data.metadata.externalModules ?? []) {
      const base = posix.join(directory, ...module);
      add(base + '.rs', root, [...parts, ...module], base);
      add(posix.join(base, 'mod.rs'), root, [...parts, ...module], base);
    }
  }
  const starts = files.map((file) => file.path).sort((a, b) => a.split('/').length - b.split('/').length);
  for (const file of starts) {
    if (/(?:^|\/)(?:lib|main)\.rs$/.test(file)) add(file, file, [], posix.dirname(file));
  }
  for (const file of starts) {
    if (!locations.has(file)) {
      const directory = file.endsWith('/mod.rs') ? posix.dirname(file) : file.slice(0, -3);
      add(file, file, [], directory);
    }
  }
  const lookupKeys = (from: string, { source, names }: Lookup) =>
    (locations.get(from) ?? []).flatMap(({ root, parts }) => {
      if (!source.startsWith('up:')) return [[root, ...(source === 'module' ? parts : []), ...names]];
      const boundary = names.indexOf('');
      const path = [...parts, ...names.slice(0, boundary)];
      const up = Number(source.slice(3));
      if (up > path.length) return [];
      return [[root, ...path.slice(0, path.length - up), ...names.slice(boundary + 1)]];
    });
  return {
    declarationKeys: (file, names, source = 'module') => lookupKeys(file.path, { source, names }),
    lookupKeys,
  };
});
