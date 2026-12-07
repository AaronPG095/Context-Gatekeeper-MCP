import { posix } from 'node:path';
import {
  bind, collectBindings, field, scope, simplePath, staticResolver, visible,
  type Lookup, type Node, type Scope,
} from './static.js';

type Import = { source: string; names: string[]; required?: string[] };
type PythonScope = Scope<Import>;
const pathParts = (node: Node | null) => simplePath(node, /\s*\.\s*/);

function targetNames(node: Node | null): Node[] {
  if (!node) return [];
  if (node.type === 'identifier') return [node];
  if (['tuple', 'list', 'pattern_list', 'tuple_pattern', 'list_pattern', 'list_splat_pattern',
    'dictionary_splat_pattern', 'as_pattern_target'].includes(node.type)) return node.namedChildren.flatMap(targetNames);
  return [];
}

export const pythonBindingResolver = staticResolver('python', (root, lines, refs, symbols) => {
  const collector = collectBindings(lines, refs, symbols);
  const pending: Array<{ site: Node; owner: PythonScope; typeOnly: boolean }> = [];
  const visit = (node: Node, owner: PythonScope, names: string[] | null, classParent?: PythonScope) => {
    const name = field(node, 'name');
    if (node.type === 'class_definition' || node.type === 'function_definition' || node.type === 'lambda') {
      const qualified = name && names && [...names, name.text];
      const isClass = node.type === 'class_definition';
      if (name) {
        const indexed = qualified && collector.declare(name, qualified, isClass);
        bind(owner, name.text, indexed ? { source: '', names: qualified } : null);
      }
      const body = field(node, 'body');
      const inner = scope(classParent ?? owner);
      const parameters = field(node, 'parameters');
      for (const param of parameters?.namedChildren ?? []) {
        const pattern = field(param, 'name') ?? (param.type.startsWith('typed_') ? param.firstNamedChild : param);
        for (const local of targetNames(pattern)) bind(inner, local.text, null);
      }
      for (const child of node.namedChildren) {
        if (child.equals(body ?? node)) {
          visit(child, inner, isClass ? qualified : null, isClass ? classParent ?? owner : undefined);
        } else if (node.type === 'class_definition' && child.equals(field(node, 'superclasses') ?? node)) {
          for (const base of child.namedChildren) pending.push({ site: base, owner, typeOnly: true });
          visit(child, owner, null);
        } else if (!child.equals(name ?? node)) {
          visit(child, owner, null);
        }
      }
      return;
    }

    if (node.type.endsWith('_comprehension') || node.type === 'generator_expression') {
      let inner = owner;
      const body = field(node, 'body');
      for (const child of node.namedChildren) {
        if (child.equals(body ?? node)) continue;
        if (child.type === 'for_in_clause') {
          for (const right of child.childrenForFieldName('right')) visit(right, inner, null);
          inner = scope(inner);
          for (const local of targetNames(field(child, 'left'))) bind(inner, local.text, null);
        } else {
          visit(child, inner, null);
        }
      }
      if (body) visit(body, inner, null);
      return;
    }

    if (node.type === 'import_statement' || node.type === 'import_from_statement') {
      const module = field(node, 'module_name');
      for (const entry of node.childrenForFieldName('name')) {
        const alias = field(entry, 'alias')?.text;
        const imported = pathParts(field(entry, 'name') ?? entry);
        if (!imported) continue;
        const source = module?.text.replace(/\s/g, '') ?? imported.join('.');
        const required = module || alias ? undefined : imported.slice(1);
        bind(owner, alias ?? imported[0], { source, names: module ? imported : [], required });
      }
      return;
    }

    if (['assignment', 'augmented_assignment', 'for_statement', 'named_expression'].includes(node.type)) {
      for (const local of targetNames(field(node, 'left') ?? name)) bind(owner, local.text, null);
    }
    if (node.type === 'as_pattern') {
      for (const local of targetNames(field(node, 'alias'))) bind(owner, local.text, null);
    }
    if (node.type === 'call' && field(node, 'function')) {
      pending.push({ site: field(node, 'function')!, owner, typeOnly: false });
    } else if (node.type === 'type' && node.firstNamedChild) {
      pending.push({ site: node.firstNamedChild, owner, typeOnly: true });
    } else if (node.type === 'generic_type' && node.firstNamedChild) {
      pending.push({ site: node.firstNamedChild, owner, typeOnly: true });
    }
    for (const child of node.namedChildren) visit(child, owner, names, classParent);
  };
  visit(root, scope<Import>(), []);
  for (const { site, owner, typeOnly } of pending) {
    const parts = pathParts(site);
    if (!parts) continue;
    const [head, ...tail] = parts;
    const binding = visible(owner, head, site.startIndex);
    if (!binding || binding.required?.some((part, index) => part !== tail[index])) continue;
    const members = tail.slice(binding.required?.length ?? 0);
    const lookup: Lookup = { source: binding.source, names: [...binding.names, ...members] };
    const submodule = binding.source && binding.names.length && members.length
      ? [{ source: [binding.source, binding.names.join('.')].join(binding.source.endsWith('.') ? '' : '.'), names: members }]
      : [];
    collector.reference(site, site, parts.at(-1)!, { tiers: [[lookup], submodule], space: typeOnly ? 'type' : undefined }, !typeOnly);
  }
  return { entries: collector.entries };
}, () => ({
  declarationKeys(file, names) {
    const module = file.path.replace(/(?:\/|^)__init__\.py$|\.py$/g, '');
    const parts = module ? module.split('/') : [];
    return [
      ['file', file.path, ...names],
      ['relative', parts.join('/'), ...names],
      ['absolute', parts.join('/'), ...names],
      ...(parts[0] === 'src' ? [['absolute', parts.slice(1).join('/'), ...names]] : []),
    ];
  },
  lookupKeys(from, { source, names }) {
    if (!source) return [['file', from, ...names]];
    const [, prefix, module] = /^(\.*)(.*)$/.exec(source)!;
    const parts = module ? module.split('.') : [];
    if (!prefix) return [['absolute', parts.join('/'), ...names]];
    const parent = posix.dirname(from);
    const base = parent === '.' ? [] : parent.split('/');
    if (prefix.length - 1 > base.length) return [];
    return [['relative', [...base.slice(0, base.length - prefix.length + 1), ...parts].join('/'), ...names]];
  },
}));
