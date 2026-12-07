import { posix } from 'node:path';
import {
  bind, collectBindings, field, scope, simplePath, staticResolver, visible,
  type Node, type Scope,
} from './static.js';

const TYPES = new Set(['type_spec', 'type_alias']);
const DECLARATIONS = new Set(['function_declaration', 'var_spec', 'const_spec', ...TYPES]);
const BLOCKS = new Set(['block', 'if_statement', 'for_statement', 'expression_switch_statement',
  'type_switch_statement', 'select_statement', 'expression_case', 'type_case', 'communication_case']);
type GoScope = Scope<string>;

export const goBindingResolver = staticResolver('go', (root, lines, refs, symbols) => {
  const packageName = root.namedChildren.find((node) => node.type === 'package_clause')?.firstNamedChild?.text;
  const collector = collectBindings(lines, refs, symbols);
  const file = scope<string>();
  const defaultImports: string[] = [];
  const dotImports: string[] = [];
  const pending: Array<{ site: Node; owner: GoScope; typeOnly: boolean }> = [];
  const visit = (node: Node, outer: GoScope) => {
    const owner = BLOCKS.has(node.type) ? scope(outer) : outer;
    if (node.type === 'import_spec') {
      const path = field(node, 'path')?.text.slice(1, -1);
      if (!path || /[\\\s]/.test(path)) return;
      const alias = field(node, 'name')?.text;
      if (alias === '.') dotImports.push(path);
      else if (!alias) defaultImports.push(path);
      else if (alias !== '_') bind(file, alias, path);
      return;
    }

    if (DECLARATIONS.has(node.type)) {
      for (const name of node.childrenForFieldName('name')) {
        if (owner === file) collector.declare(name, [name.text], TYPES.has(node.type));
        else bind(owner, name.text, null, TYPES.has(node.type) ? name.endIndex : node.endIndex);
      }
    } else if (['short_var_declaration', 'range_clause', 'receive_statement'].includes(node.type) &&
      node.children.some((child) => child.type === ':=')) {
      for (const local of field(node, 'left')?.namedChildren ?? []) {
        if (local.type === 'identifier') bind(owner, local.text, null, node.endIndex);
      }
    }

    if (node.type === 'call_expression') {
      let site = field(node, 'function');
      if (site?.type === 'index_expression') site = field(site, 'operand');
      if (site) pending.push({ site, owner, typeOnly: false });
    } else if (node.type === 'qualified_type' ||
      node.type === 'type_identifier' && node.parent && !['qualified_type', 'package_clause'].includes(node.parent.type) &&
      !field(node.parent, 'name')?.equals(node)) {
      pending.push({ site: node, owner, typeOnly: true });
    }

    const body = field(node, 'body');
    let functionBody = owner;
    if (body && ['function_declaration', 'method_declaration', 'func_literal'].includes(node.type)) {
      functionBody = scope(owner);
      for (const group of ['parameters', 'receiver', 'result', 'type_parameters']) {
        for (const param of field(node, group)?.namedChildren ?? []) {
          for (const name of param.childrenForFieldName('name')) bind(functionBody, name.text, null);
        }
      }
    }
    for (const child of node.namedChildren) visit(child, child.equals(body ?? node) ? functionBody : owner);
  };
  visit(root, file);
  for (const { site, owner, typeOnly } of pending) {
    const parts = simplePath(site, /\s*\.\s*/);
    if (!parts || parts.length > 2) continue;
    const [head, member] = parts;
    const binding = visible(owner, head, site.startIndex);
    if (binding === null) continue;
    const tiers = member
      ? [binding ? [{ source: binding, names: [member], exported: true }]
        : defaultImports.map((source) => ({ source, names: [head, member], exported: true }))]
      : binding ? [] : [
        dotImports.map((source) => ({ source, names: [head], exported: true })),
        [{ source: '', names: [head] }],
      ];
    const anchor = field(site, 'field') ?? field(site, 'name') ?? site;
    collector.reference(site, anchor, member ?? head, { tiers, space: typeOnly ? 'type' : undefined }, !typeOnly);
  }
  return { entries: collector.entries, packageName };
}, (files) => {
  const byPath = new Map(files.map((file) => [file.path, file.metadata]));
  return {
    declarationKeys(file, names) {
      const { packageName, importPath } = file.metadata;
      if (!packageName) return [];
      const directory = posix.dirname(file.path);
      const imported = file.path.endsWith('_test.go') || packageName === 'main'
        ? [] : [['import', importPath ?? directory, ...names],
          ['default', importPath ?? directory, packageName, ...names],
          ['relative', directory, ...names], ['relative-default', directory, packageName, ...names]];
      return [['package', directory, packageName, ...names], ...imported];
    },
    lookupKeys(from, { source, names }) {
      if (!source) return [['package', posix.dirname(from), byPath.get(from)?.packageName ?? '', ...names]];
      const kind = names.length > 1 ? 'default' : 'import';
      if (/^\.\.?(?:\/|$)/.test(source)) {
        const directory = posix.join(posix.dirname(from), source);
        return [[kind === 'default' ? 'relative-default' : 'relative', directory, ...names]];
      }
      return [[kind, source, ...names]];
    },
  };
});
