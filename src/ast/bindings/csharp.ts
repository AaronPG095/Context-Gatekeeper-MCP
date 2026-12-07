import {
  bind, collectBindings, field, scope, simplePath, staticResolver, visible,
  type Lookup, type Node, type Scope,
} from './static.js';

const TYPES = new Set(['class_declaration', 'interface_declaration', 'struct_declaration', 'record_declaration',
  'enum_declaration', 'delegate_declaration']);
const NAMESPACES = new Set(['namespace_declaration', 'file_scoped_namespace_declaration']);
const METHOD_SCOPES = new Set(['method_declaration', 'constructor_declaration', 'local_function_statement',
  'lambda_expression', 'anonymous_method_expression']);
const clean = (name: string) => name.replace(/^@/, '');

function pathParts(node: Node | null): string[] | undefined {
  if (!node) return;
  if (node.type === 'generic_name') return pathParts(node.firstNamedChild);
  if (['member_access_expression', 'qualified_name', 'alias_qualified_name'].includes(node.type)) {
    const left = pathParts(node.firstNamedChild);
    const right = pathParts(node.lastNamedChild);
    if (left && right) return [...left, ...right];
    return;
  }
  return simplePath(node, /\s*\.\s*/)?.map(clean);
}

interface Using {
  names: string[];
  alias?: string;
  static: boolean;
}

interface Context {
  names: string[];
  enclosingTypes: string[][];
  aliases: Scope<Using>;
  values: Scope<never>;
  types: Scope<never>;
  imports: Using[][];
}

function readUsing(node: Node): Using | undefined {
  const names = pathParts(node.lastNamedChild);
  if (!names) return;
  const alias = node.firstNamedChild?.type === 'name_equals' ? node.firstNamedChild.firstNamedChild?.text : undefined;
  return {
    alias: alias && clean(alias), static: node.children.some((child) => child.type === 'static'),
    names: names[0] === 'global' && node.lastNamedChild?.text.includes('global::') ? names.slice(1) : names,
  };
}

function lookup(names: string[]): Lookup {
  return { source: '', names };
}

function importedLookup(directive: Using, parts: string[], typeOnly: boolean): Lookup[] {
  if (directive.alias) return directive.alias === parts[0] ? [lookup([...directive.names, ...parts.slice(1)])] : [];
  if (directive.static && typeOnly) return [lookup([...directive.names, ...parts])];
  if (!directive.static && parts.length === 1 && !typeOnly) return [];
  return [lookup([...directive.names, ...parts])];
}

function* typeSites(node: Node): Generator<Node> {
  if (pathParts(node)) yield node;
  else if (['array_type', 'nullable_type', 'pointer_type', 'tuple_type', 'tuple_element', 'ref_type'].includes(node.type)) {
    for (const child of node.namedChildren) {
      if (!field(node, 'name')?.equals(child)) yield* typeSites(child);
    }
  }
}

export const csharpBindingResolver = staticResolver('csharp', (root, lines, refs, symbols) => {
  const collector = collectBindings(lines, refs, symbols);
  const globalUsings: string[] = [];
  const pending: Array<{ site: Node; context: Context; typeOnly: boolean }> = [];
  const visit = (node: Node, outer: Context) => {
    let context = outer;
    const name = field(node, 'name');
    const declared = name && clean(name.text);
    if (NAMESPACES.has(node.type)) {
      context = { ...outer, names: [...outer.names, ...(pathParts(name) ?? [])] };
    }
    if (NAMESPACES.has(node.type) || node.type === 'compilation_unit') {
      const aliases = scope(outer.aliases);
      const imports: Using[] = [];
      const body = field(node, 'body') ?? node;
      for (const child of body.namedChildren) {
        if (child.type !== 'using_directive') continue;
        const directive = readUsing(child);
        if (!directive) continue;
        if (child.children.some((token) => token.type === 'global')) globalUsings.push(JSON.stringify(directive));
        else if (directive.alias) bind(aliases, directive.alias, directive);
        else imports.push(directive);
      }
      context = { ...context, aliases, imports: [imports, ...outer.imports] };
    }
    if (node.type === 'using_directive') return;

    if (TYPES.has(node.type) && declared) {
      const names = [...(outer.enclosingTypes[0] ?? outer.names), declared];
      collector.declare(name, names, true);
      context = { ...context, values: scope(context.values), types: scope(context.types),
        enclosingTypes: [names, ...outer.enclosingTypes] };
    } else if (declared && context.enclosingTypes.length) {
      if (node.type === 'method_declaration') {
        if (node.namedChildren.some((child) => child.type === 'modifier' && child.text === 'static')) {
          collector.declare(name, [...context.enclosingTypes[0], declared], false);
        } else {
          bind(context.values, declared, null);
        }
      } else if (node.type === 'property_declaration') {
        bind(context.values, declared, null);
      }
    }

    if (METHOD_SCOPES.has(node.type) || ['block', 'for_statement', 'foreach_statement', 'catch_clause'].includes(node.type)) {
      if (node.type === 'local_function_statement' && declared) bind(context.values, declared, null);
      context = { ...context, values: scope(context.values), types: scope(context.types) };
      if (node.type === 'foreach_statement') {
        const local = field(node, 'left');
        if (local?.type === 'identifier') bind(context.values, clean(local.text), null);
      }
    }
    if (node.type === 'variable_declarator' || ['parameter', 'catch_declaration', 'type_parameter'].includes(node.type)) {
      const local = name ?? (node.type === 'variable_declarator' ? node.firstNamedChild : null);
      if (local?.type === 'identifier') bind(node.type === 'type_parameter' ? context.types : context.values, clean(local.text), null);
    }

    const type = field(node, 'type');
    if (type) for (const site of typeSites(type)) pending.push({ site, context, typeOnly: true });
    if (node.type === 'base_list' || node.type === 'type_argument_list') {
      for (const child of node.namedChildren) {
        for (const site of typeSites(child)) pending.push({ site, context, typeOnly: true });
      }
    }
    const fn = node.type === 'invocation_expression' && field(node, 'function');
    if (fn) pending.push({ site: fn, context, typeOnly: false });
    for (const child of node.namedChildren) visit(child, context);
  };
  visit(root, { names: [], enclosingTypes: [], aliases: scope(), values: scope(), types: scope(), imports: [] });
  for (const { site, context, typeOnly } of pending) {
    const parts = pathParts(site);
    if (!parts) continue;
    const absolute = parts[0] === 'global' && /\bglobal\s*::/.test(site.text);
    if (absolute) parts.shift();
    if (!parts.length) continue;
    if (!absolute && (visible(context.types, parts[0], site.startIndex) === null ||
      !typeOnly && visible(context.values, parts[0], site.startIndex) === null)) continue;
    const alias = absolute ? undefined : visible(context.aliases, parts[0], site.startIndex);
    if (alias === null) continue;
    const namespaceTiers = context.names.map((_, index) => [lookup([...context.names.slice(0, context.names.length - index), ...parts])]);
    const tiers = absolute ? [[lookup(parts)]] : alias ? [importedLookup(alias, parts, typeOnly)] : [
      ...context.enclosingTypes.map((names) => [lookup([...names, ...parts])]),
      ...namespaceTiers,
      ...context.imports.map((group) => group.flatMap((directive) => importedLookup(directive, parts, typeOnly))),
      [{ source: typeOnly ? 'global-type' : 'global-call', names: parts }],
      [lookup(parts)],
    ];
    collector.reference(site, site, parts.at(-1)!, { tiers, space: typeOnly ? 'type' : 'value' }, !typeOnly);
  }
  return { entries: collector.entries, globalUsings };
}, (files) => {
  const directives = [...new Set(files.flatMap((file) => file.metadata.globalUsings ?? []))]
    .map((directive) => JSON.parse(directive) as Using);
  return {
    declarationKeys: (_file, names) => [names],
    lookupKeys(_from, { source, names }) {
      if (!source) return [names];
      return directives.flatMap((directive) => importedLookup(directive, names, source === 'global-type').map((entry) => entry.names));
    },
  };
});
