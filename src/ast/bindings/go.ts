import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { LanguageIndexAdapter } from '../binding-resolver.js';
import { leadingComments, makeSignature, type AddRef, type SyntaxNode } from '../syntax.js';
import type { SymbolInput } from '../../store/symbols.js';
import {
  bind, collectBindings, declarationSpan, field, scope, simplePath, staticResolver, visible,
  type Node, type Scope,
} from './static.js';

const TYPES = new Set(['type_spec', 'type_alias']);
const DECLARATIONS = new Set(['function_declaration', 'var_spec', 'const_spec', ...TYPES]);
const BLOCKS = new Set(['block', 'if_statement', 'for_statement', 'expression_switch_statement',
  'type_switch_statement', 'select_statement', 'expression_case', 'type_case', 'communication_case']);
type GoScope = Scope<string>;

const GO_SYMBOLS = new Map([
  ['function_declaration', 'function'], ['method_declaration', 'method'],
  ['type_spec', 'type'], ['type_alias', 'type'], ['const_spec', 'const'], ['var_spec', 'variable'],
]);
function goImportPath(rootDir: string, relPath: string, modules: Map<string, string | undefined>): string | undefined {
  const parts = relPath.split('/').slice(0, -1);
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const directory = parts.slice(0, depth).join('/');
    if (!modules.has(directory)) {
      const manifest = join(rootDir, directory, 'go.mod');
      const stat = lstatSync(manifest, { throwIfNoEntry: false });
      const text = stat?.isFile() ? readFileSync(manifest, 'utf8') : '';
      const module = /^\s*module[ \t]+(?:"([^"\s]+)"|([^\s"]+))/m.exec(text);
      modules.set(directory, module ? module[1] ?? module[2] : stat ? '' : undefined);
    }
    const module = modules.get(directory);
    if (module !== undefined) return module ? [module, ...parts.slice(depth)].join('/') : undefined;
  }
}

function walkGo(
  node: SyntaxNode,
  lines: string[],
  scope: string | undefined,
  symbols: SymbolInput[],
  addRef: AddRef,
  insideFunction = false,
): void {
  const kind = GO_SYMBOLS.get(node.type);
  const params = node.childForFieldName('receiver');
  const receiver = params?.firstNamedChild?.childForFieldName('type')?.text;
  const owner = receiver?.replace(/^\*/, '').split('[')[0] ?? scope;
  const nameNode = node.childForFieldName('name');

  if (kind && nameNode && !insideFunction) {
    const name = nameNode.text;
    const qualifiedName = owner ? owner + '.' + name : name;
    const declaration = /_spec$|^type_alias$/.test(node.type) &&
      node.parent?.startPosition.row === node.startPosition.row ? node.parent : node;
    const names = node.childrenForFieldName('name');
    for (const declaredName of names) {
      symbols.push({
        name: declaredName.text,
        qualifiedName: owner ? owner + '.' + declaredName.text : declaredName.text,
        kind: kind === 'function' && owner ? 'method' : kind,
        signature: makeSignature(declaration, lines),
        docstring: leadingComments(declaration),
        isExported: /^\p{Lu}/u.test(declaredName.text),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: owner,
        declaration: declarationSpan(node, declaredName),
      });
    }
    scope = qualifiedName;
  }

  if (node.type === 'call_expression') {
    let target = node.childForFieldName('function');
    if (target?.type === 'generic_function') target = target.childForFieldName('function');
    if (target) {
      const name = target.childForFieldName('field') ?? target.childForFieldName('name') ?? target;
      if (/^(?:identifier|field_identifier|type_identifier)$/.test(name.type)) {
        addRef(name.text, name);
      }
    }
  } else if (node.type === 'type_identifier' && !node.parent?.childForFieldName('name')?.equals(node)) {
    addRef(node.text, node);
  }

  const inBody = insideFunction || kind === 'function' || kind === 'method';
  for (const child of node.namedChildren) {
    walkGo(child, lines, scope, symbols, addRef, inBody);
  }
}

const binding = staticResolver('go', (root, lines, refs, symbols) => {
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

export const goIndexAdapter: LanguageIndexAdapter = {
  ...binding,
  invalidatesOn: (path) => posix.basename(path) === 'go.mod',
  createCacheKey(rootDir) {
    const modules = new Map<string, string | undefined>();
    return (path) => goImportPath(rootDir, path, modules);
  },
  extractSymbols(root, lines, symbols, addRef) {
    walkGo(root, lines, undefined, symbols, addRef);
  },
  extract(root, lines, refs, symbols, importPath) {
    return { ...binding.extract(root, lines, refs, symbols), importPath };
  },
};
