import type Parser from 'web-tree-sitter';
import type { SymbolInput, SymbolRefInput } from '../store/symbols.js';
import type { SupportedLang } from './parser.js';
import { bindingResolverFor, type BindingMetadata } from './binding-resolver.js';
import { declarationSpan } from './bindings/static.js';
import { defaultExportKind } from './typescript-bindings.js';

export interface ExtractedFileAst {
  symbols: SymbolInput[];
  refs: SymbolRefInput[];
  lineCount: number;
  bindings?: BindingMetadata;
}

type SyntaxNode = Parser.SyntaxNode;
type AddRef = (name: string | undefined, node: SyntaxNode, call?: boolean) => void;

const GO_SYMBOLS = new Map([
  ['function_declaration', 'function'], ['method_declaration', 'method'],
  ['type_spec', 'type'], ['type_alias', 'type'], ['const_spec', 'const'], ['var_spec', 'variable'],
]);
const RUST_SYMBOLS = new Map([
  ['function_item', 'function'], ['function_signature_item', 'method'],
  ['struct_item', 'struct'], ['enum_item', 'enum'], ['union_item', 'union'],
  ['trait_item', 'trait'], ['type_item', 'type'], ['associated_type', 'type'],
  ['mod_item', 'module'], ['const_item', 'const'], ['static_item', 'static'],
  ['macro_definition', 'macro'],
]);

const IGNORE_REFS = new Set([
  'console',
  'Math',
  'Object',
  'Array',
  'String',
  'Number',
  'Boolean',
  'Promise',
  'Error',
  'Map',
  'Set',
  'Date',
  'JSON',
  'Buffer',
  'void',
  'string',
  'number',
  'boolean',
  'any',
  'unknown',
  'never',
  'object',
  'Task',
  'List',
  'Dictionary',
  'IEnumerable',
  'IReadOnlyList',
  'Console',
  'Exception',
  'Guid',
  'DateTime',
]);

/**
 * Parses `source` with `parser` and extracts symbols + call/type references.
 * Always deletes the native WASM syntax tree in `finally`.
 */
export function extractFileAst(
  lang: SupportedLang,
  source: string,
  parser: Parser,
): ExtractedFileAst {
  const normalizedSource = source.replace(/\r\n/g, '\n');
  const lines = normalizedSource.split('\n');
  const tree = parser.parse(normalizedSource);

  try {
    const symbols: SymbolInput[] = [];
    const refs: SymbolRefInput[] = [];
    const seenRefs = new Set<string>();

    const addRef: AddRef = (name, node, call) => {
      if (!name) return;
      const scopedOnly = name.length <= 1 || IGNORE_REFS.has(name);
      if (scopedOnly && !call) return;
      const lineNo = node.startPosition.row + 1;
      const colNo = node.startPosition.column + 1;
      const key = `${name}:${lineNo}:${colNo}`;
      if (seenRefs.has(key)) return;
      seenRefs.add(key);
      const callee = call
        ? node.childForFieldName('property') ?? node.childForFieldName('attribute') ??
          node.childForFieldName('name') ?? node.childForFieldName('field') ?? node
        : undefined;
      const calleeCol = callee?.startPosition.row === node.startPosition.row &&
        /^[@$\p{L}_][$\p{L}\p{M}\p{N}_]*$/u.test(callee.text) ? callee.startPosition.column + 1 : undefined;
      refs.push({
        symbolName: name,
        lineNo,
        colNo,
        snippet: (lines[node.startPosition.row] ?? '').trim().slice(0, 160),
        scopedOnly: scopedOnly || undefined,
        callOffset: calleeCol === undefined ? undefined : node.startIndex,
        calleeCol,
      });
    };

    if (lang === 'csharp') {
      walkCSharp(tree.rootNode, lines, undefined, symbols, addRef);
    } else if (lang === 'python') {
      walkPython(tree.rootNode, lines, undefined, symbols, addRef);
    } else if (lang === 'go' || lang === 'rust') {
      walkGoOrRust(tree.rootNode, lang, lines, undefined, symbols, addRef);
    } else {
      walkTypeScript(tree.rootNode, lines, undefined, false, symbols, addRef);
    }

    return {
      symbols,
      refs,
      lineCount: lines.length,
      bindings: bindingResolverFor(lang)?.extract(tree.rootNode, lines, refs, symbols),
    };
  } finally {
    tree.delete();
  }
}

function makeSignature(node: SyntaxNode, lines: string[]): string {
  const firstLine = (lines[node.startPosition.row] ?? '').trim();
  const cleaned = firstLine.replace(/\{\s*$/, '').trim();
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

function getFieldText(node: SyntaxNode, field: string): string | undefined {
  return node.childForFieldName(field)?.text;
}

function cleanComment(text: string): string {
  return text.replace(/^(?:\/\*+!?|<#|<!--)/, '').replace(/(?:\*\/|#>|-->)$/, '')
    .split('\n')
    .map((line) => line.trim().replace(/^(?:\/\/[/!]?|#|\*)\s?/, '').trim())
    .join('\n')
    .trim();
}

function leadingComments(node: SyntaxNode): string | undefined {
  let start = node;
  const comments: string[] = [];
  for (let prev = node.previousNamedSibling; prev; prev = prev.previousNamedSibling) {
    if (start.startPosition.row - prev.endPosition.row > 1) break;
    if (prev.type === 'attribute_item') {
      start = prev;
      continue;
    }
    if (!/^(?:comment|line_comment|block_comment)$/.test(prev.type)) break;
    if (prev.previousNamedSibling?.endPosition.row === prev.startPosition.row) break;
    comments.unshift(cleanComment(prev.text));
    start = prev;
  }
  return comments.join('\n').trim() || undefined;
}

function pythonDocstring(node: SyntaxNode): string | undefined {
  const first = node.childForFieldName('body')?.namedChildren.find((child) => child.type !== 'comment');
  const expression = first?.type === 'expression_statement' ? first.firstNamedChild : null;
  if (expression?.type === 'string') {
    const text = expression.text;
    const quote = /^[ru]?("""|'''|"|')/i.exec(text)?.[1];
    if (quote && text.endsWith(quote)) {
      return text.slice(text.indexOf(quote) + quote.length, -quote.length).trim() || undefined;
    }
  }
  return leadingComments(node.parent?.type === 'decorated_definition' ? node.parent : node);
}

function walkGoOrRust(
  node: SyntaxNode,
  lang: 'go' | 'rust',
  lines: string[],
  scope: string | undefined,
  symbols: SymbolInput[],
  addRef: AddRef,
  insideFunction = false,
): void {
  const go = lang === 'go';
  const kind = (go ? GO_SYMBOLS : RUST_SYMBOLS).get(node.type);
  const params = node.childForFieldName('receiver');
  const receiver = params?.firstNamedChild?.childForFieldName('type')?.text;
  const owner = receiver?.replace(/^\*/, '').split('[')[0] ?? scope;
  const nameNode = node.childForFieldName('name');

  if (kind && nameNode && !insideFunction) {
    const name = nameNode.text;
    const qualifiedName = owner ? owner + '.' + name : name;
    const declaration = go && /_spec$|^type_alias$/.test(node.type) &&
      node.parent?.startPosition.row === node.startPosition.row ? node.parent : node;
    const names = go ? node.childrenForFieldName('name') : [nameNode];
    for (const declaredName of names) {
      symbols.push({
        name: declaredName.text,
        qualifiedName: owner ? owner + '.' + declaredName.text : declaredName.text,
        kind: kind === 'function' && owner && node.parent?.parent?.type !== 'mod_item' ? 'method' : kind,
        signature: makeSignature(declaration, lines),
        docstring: leadingComments(declaration),
        isExported: go ? /^\p{Lu}/u.test(declaredName.text) :
          node.namedChildren.some((child) => child.type === 'visibility_modifier'),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: owner,
        declaration: declarationSpan(node, declaredName),
      });
    }
    scope = qualifiedName;
  } else if (node.type === 'impl_item') {
    const type = node.childForFieldName('type');
    const name = type && (getFieldText(type, 'type') ?? getFieldText(type, 'name') ?? type.text);
    if (name) scope = scope ? scope + '.' + name : name;
  }

  if (node.type === 'call_expression' || node.type === 'macro_invocation') {
    let target = node.childForFieldName('function') ?? node.childForFieldName('macro');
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
    walkGoOrRust(child, lang, lines, scope, symbols, addRef, inBody);
  }
}

function walkTypeScript(
  node: SyntaxNode,
  lines: string[],
  parentQualified: string | undefined,
  parentExported: boolean,
  symbols: SymbolInput[],
  addRef: AddRef,
): void {
  const t = node.type;

  if (t === 'export_statement') {
    for (const child of node.namedChildren) {
      walkTypeScript(child, lines, parentQualified, true, symbols, addRef);
    }
    return;
  }

  if (t === 'ambient_declaration' && node.firstNamedChild) {
    walkTypeScript(node.firstNamedChild, lines, parentQualified, parentExported, symbols, addRef);
    return;
  }

  const defaultKind = node.parent?.type === 'export_statement' &&
    node.parent.childForFieldName('value')?.equals(node) &&
    node.parent.children.some((child) => child.type === 'default') ? defaultExportKind(t) : undefined;

  if (
    defaultKind ||
    t === 'function_declaration' ||
    t === 'generator_function_declaration' ||
    (t === 'function_signature' && node.parent?.type === 'ambient_declaration') ||
    t === 'class_declaration' ||
    t === 'abstract_class_declaration' ||
    t === 'interface_declaration' ||
    t === 'type_alias_declaration' ||
    t === 'enum_declaration'
  ) {
    const nameNode = defaultKind ? node : node.childForFieldName('name');
    if (nameNode) {
      const name = defaultKind ? 'default' : nameNode.text;
      const kind = defaultKind ?? t
        .replace('abstract_class_declaration', 'class')
        .replace(/^(?:generator_function_declaration|function_signature)$/, 'function')
        .replace('_declaration', '')
        .replace('type_alias', 'type');
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind,
        signature: makeSignature(node, lines),
        docstring: leadingComments(node.parent?.type === 'export_statement' ? node.parent : node),
        isExported: parentExported,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });

      const body = node.childForFieldName('body');
      if (body) {
        walkTypeScript(body, lines, qualifiedName, false, symbols, addRef);
      }
      // Also collect type references on heritage/params outside body.
      for (const child of node.namedChildren) {
        if (child !== body && child.type !== 'type_identifier' && child.type !== 'identifier') {
          walkTypeScriptRefsOnly(child, addRef);
        }
      }
      return;
    }
  }

  if (t === 'method_definition' || t === 'method_signature') {
    const nameNode = node.childForFieldName('name');
    if (nameNode) {
      const name = nameNode.text;
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind: 'method',
        signature: makeSignature(node, lines),
        docstring: leadingComments(node),
        isExported: false,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });
      const body = node.childForFieldName('body');
      if (body) walkTypeScriptRefsOnly(body, addRef);
      const params = node.childForFieldName('parameters');
      if (params) walkTypeScriptRefsOnly(params, addRef);
      return;
    }
  }

  if (
    (t === 'lexical_declaration' || t === 'variable_declaration') &&
    !parentQualified
  ) {
    for (const decl of node.namedChildren) {
      if (decl.type !== 'variable_declarator') continue;
      const nameNode = decl.childForFieldName('name');
      const valNode = decl.childForFieldName('value');
      if (
        nameNode &&
        valNode &&
        (valNode.type === 'arrow_function' || valNode.type === 'function_expression')
      ) {
        const name = nameNode.text;
        symbols.push({
          name,
          qualifiedName: name,
          kind: 'function',
          signature: makeSignature(node, lines),
          docstring: leadingComments(node.parent?.type === 'export_statement' ? node.parent : node),
          isExported: parentExported,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          declaration: declarationSpan(decl, nameNode),
        });
        walkTypeScriptRefsOnly(valNode, addRef);
      } else if (valNode) {
        walkTypeScriptRefsOnly(valNode, addRef);
      }
    }
    return;
  }

  if (t === 'call_expression') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'member_expression'
          ? fn.childForFieldName('property')?.text
          : fn.text;
      addRef(refName, fn, true);
    }
  } else if (t === 'new_expression') {
    const ctor = node.childForFieldName('constructor');
    if (ctor) {
      const refName =
        ctor.type === 'member_expression'
          ? ctor.childForFieldName('property')?.text
          : ctor.text;
      addRef(refName, ctor, true);
    }
  } else if (t === 'type_identifier') {
    addRef(node.text, node);
  } else if (t === 'jsx_opening_element' || t === 'jsx_self_closing_element') {
    const tag = node.childForFieldName('name');
    if (tag && /^[A-Z]/.test(tag.text)) {
      addRef(tag.text, tag);
    }
  }

  for (const child of node.namedChildren) {
    walkTypeScript(child, lines, parentQualified, false, symbols, addRef);
  }
}

function walkTypeScriptRefsOnly(
  node: SyntaxNode,
  addRef: AddRef,
): void {
  const t = node.type;
  if (t === 'call_expression') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'member_expression'
          ? fn.childForFieldName('property')?.text
          : fn.text;
      addRef(refName, fn, true);
    }
  } else if (t === 'new_expression') {
    const ctor = node.childForFieldName('constructor');
    if (ctor) {
      const refName =
        ctor.type === 'member_expression'
          ? ctor.childForFieldName('property')?.text
          : ctor.text;
      addRef(refName, ctor, true);
    }
  } else if (t === 'type_identifier') {
    addRef(node.text, node);
  } else if (t === 'jsx_opening_element' || t === 'jsx_self_closing_element') {
    const tag = node.childForFieldName('name');
    if (tag && /^[A-Z]/.test(tag.text)) {
      addRef(tag.text, tag);
    }
  }
  for (const child of node.namedChildren) {
    walkTypeScriptRefsOnly(child, addRef);
  }
}

function hasPublicOrInternalModifier(node: SyntaxNode): boolean {
  for (const child of node.namedChildren) {
    if (child.type === 'modifier') {
      const text = child.text;
      if (text === 'public' || text === 'internal') return true;
    }
  }
  return false;
}

function walkCSharp(
  node: SyntaxNode,
  lines: string[],
  parentQualified: string | undefined,
  symbols: SymbolInput[],
  addRef: AddRef,
): void {
  const t = node.type;

  if (
    t === 'class_declaration' ||
    t === 'interface_declaration' ||
    t === 'struct_declaration' ||
    t === 'record_declaration' ||
    t === 'enum_declaration'
  ) {
    const nameNode = node.childForFieldName('name');
    if (nameNode) {
      const name = nameNode.text;
      const kind = t.replace('_declaration', '');
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind,
        signature: makeSignature(node, lines),
        docstring: leadingComments(node),
        isExported: hasPublicOrInternalModifier(node),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });
      const body = node.childForFieldName('body');
      if (body) {
        walkCSharp(body, lines, qualifiedName, symbols, addRef);
      }
      for (const child of node.namedChildren) {
        if (child !== body && child.type === 'base_list') {
          walkCSharpRefsOnly(child, addRef);
        }
      }
      return;
    }
  }

  if (
    t === 'method_declaration' ||
    t === 'constructor_declaration' ||
    t === 'property_declaration'
  ) {
    const nameNode = node.childForFieldName('name');
    if (nameNode) {
      const name = nameNode.text;
      const kind =
        t === 'method_declaration'
          ? 'method'
          : t === 'constructor_declaration'
            ? 'constructor'
            : 'property';
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind,
        signature: makeSignature(node, lines),
        docstring: leadingComments(node),
        isExported: hasPublicOrInternalModifier(node),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });
      const body = node.childForFieldName('body');
      if (body) {
        walkCSharpRefsOnly(body, addRef);
      }
      const params = node.childForFieldName('parameters');
      if (params) {
        walkCSharpRefsOnly(params, addRef);
      }
      return;
    }
  }

  if (t === 'invocation_expression') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'member_access_expression'
          ? fn.childForFieldName('name')?.text
          : fn.text;
      addRef(refName, fn, true);
    }
  } else if (t === 'object_creation_expression') {
    const typeNode = node.childForFieldName('type');
    if (typeNode) {
      addRef(typeNode.text, typeNode);
    }
  }

  for (const child of node.namedChildren) {
    walkCSharp(child, lines, parentQualified, symbols, addRef);
  }
}

function walkCSharpRefsOnly(
  node: SyntaxNode,
  addRef: AddRef,
): void {
  const t = node.type;
  if (t === 'invocation_expression') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'member_access_expression'
          ? fn.childForFieldName('name')?.text
          : fn.text;
      addRef(refName, fn, true);
    }
  } else if (t === 'object_creation_expression') {
    const typeNode = node.childForFieldName('type');
    if (typeNode) {
      addRef(typeNode.text, typeNode);
    }
  } else if (t === 'identifier' && node.parent?.type === 'parameter') {
    // Only type annotations, not parameter names.
    if (node === node.parent.childForFieldName('type')) {
      addRef(node.text, node);
    }
  } else if (
    t === 'identifier' &&
    (node.parent?.type === 'base_list' || node.parent?.type === 'simple_base_type')
  ) {
    addRef(node.text, node);
  }

  for (const child of node.namedChildren) {
    walkCSharpRefsOnly(child, addRef);
  }
}

function walkPython(
  node: SyntaxNode,
  lines: string[],
  parentQualified: string | undefined,
  symbols: SymbolInput[],
  addRef: AddRef,
): void {
  const t = node.type;

  if (t === 'class_definition') {
    const nameNode = node.childForFieldName('name');
    if (nameNode) {
      const name = nameNode.text;
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind: 'class',
        signature: makeSignature(node, lines),
        docstring: pythonDocstring(node),
        isExported: !name.startsWith('_'),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });
      const body = node.childForFieldName('body');
      if (body) walkPython(body, lines, qualifiedName, symbols, addRef);
      return;
    }
  }

  if (t === 'function_definition') {
    const nameNode = node.childForFieldName('name');
    if (nameNode) {
      const name = nameNode.text;
      const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
      symbols.push({
        name,
        qualifiedName,
        kind: parentQualified ? 'method' : 'function',
        signature: makeSignature(node, lines),
        docstring: pythonDocstring(node),
        isExported: !parentQualified && !name.startsWith('_'),
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentQualifiedName: parentQualified,
        declaration: declarationSpan(node, nameNode),
      });
      const body = node.childForFieldName('body');
      if (body) walkPythonRefsOnly(body, addRef);
      const params = node.childForFieldName('parameters');
      if (params) walkPythonRefsOnly(params, addRef);
      return;
    }
  }

  if (t === 'call') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'attribute' ? fn.childForFieldName('attribute')?.text : fn.text;
      addRef(refName, fn, true);
    }
  }

  for (const child of node.namedChildren) {
    walkPython(child, lines, parentQualified, symbols, addRef);
  }
}

function walkPythonRefsOnly(
  node: SyntaxNode,
  addRef: AddRef,
): void {
  if (node.type === 'call') {
    const fn = node.childForFieldName('function');
    if (fn) {
      const refName =
        fn.type === 'attribute' ? fn.childForFieldName('attribute')?.text : fn.text;
      addRef(refName, fn, true);
    }
  }
  for (const child of node.namedChildren) {
    walkPythonRefsOnly(child, addRef);
  }
}

export function extractPowerShell(source: string): ExtractedFileAst {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const symbols: SymbolInput[] = [];
  const scopes: Array<SymbolInput | undefined> = [];
  const tokens = new RegExp([
    /<#(?:[\s\S]*?#>|[\s\S]*$)|#[^\n]*/.source,
    /@"[^\n]*\n[\s\S]*?^"@|@'[^\n]*\n[\s\S]*?^'@/.source,
    /'(?:''|[^'])*'|"(?:`[\s\S]|""|[^"`])*"|`[\s\S]/.source,
    /(?<=^|[;{}])[ \t]*(?<kind>function|filter|workflow|class|enum)[ \t]+(?<name>[\w-]+(?::[\w-]+)?)/.source,
    /[(){}]/.source,
  ].join('|'), 'gim');
  const locate = lineLocator(text);
  let pending: SymbolInput | undefined;
  let scope: SymbolInput | undefined;
  let parenDepth = 0;
  let declarationDepth = 0;
  let comments: string[] = [];
  let commentEnd = 0;

  for (const token of text.matchAll(tokens)) {
    const value = token[0];
    const { row, column } = locate(token.index);
    const { kind, name } = token.groups ?? {};
    const contiguous = comments.length > 0 &&
      /^[ \t]*(?:\n[ \t]*)?$/.test(text.slice(commentEnd, token.index));
    if (value.startsWith('#') || value.startsWith('<#')) {
      if (!contiguous) comments = [];
      if (!lines[row].slice(0, column).trim()) {
        comments.push(cleanComment(value));
        commentEnd = token.index + value.length;
      }
      continue;
    }

    if (kind && name) {
      declarationDepth = parenDepth;
      const bareName = name.split(':').at(-1)!;
      pending = {
        name: bareName,
        qualifiedName: scope ? scope.qualifiedName + '.' + bareName : bareName,
        kind: kind.toLowerCase(),
        signature: lines[row].trim().replace(/\{\s*$/, '').trim().slice(0, 160),
        docstring: contiguous ? comments.join('\n').trim() || undefined : undefined,
        isExported: !scope && !/^private:/i.test(name),
        parentQualifiedName: scope?.qualifiedName,
        startLine: row + 1,
        endLine: row + 1,
      };
      symbols.push(pending);
    } else if (value === '{') {
      scopes.push(scope);
      if (pending && parenDepth === declarationDepth) {
        scope = pending;
        pending = undefined;
      }
    } else if (value === '}' && scopes.length > 0) {
      const previous = scopes.pop();
      if (scope && scope !== previous) scope.endLine = row + 1;
      scope = previous;
    } else if (value === '(') {
      parenDepth += 1;
    } else if (value === ')') {
      parenDepth -= 1;
    }
    comments = [];
  }
  return { symbols, refs: [], lineCount: lines.length };
}

// Both lightweight scanners visit source offsets in order.
function lineLocator(source: string) {
  let row = 0;
  let lineStart = 0;
  let nextBreak = source.indexOf('\n');
  return (offset: number) => {
    while (nextBreak !== -1 && nextBreak < offset) {
      row += 1;
      lineStart = nextBreak + 1;
      nextBreak = source.indexOf('\n', lineStart);
    }
    return { row, column: offset - lineStart };
  };
}

const XAML_EVENTS = new Set([
  'Click', 'DoubleClick', 'Loaded', 'Unloaded', 'Initialized', 'Closing', 'Closed',
  'Tapped', 'DoubleTapped', 'RightTapped', 'Holding', 'GotFocus', 'LostFocus',
  'Checked', 'Unchecked', 'Indeterminate', 'Drop', 'DragEnter', 'DragLeave',
  'DragOver', 'DragStarting', 'DropCompleted', 'Submit', 'KeyDown', 'KeyUp',
  'PreviewKeyDown', 'PreviewKeyUp', 'MouseEnter', 'MouseLeave', 'MouseMove',
  'MouseDown', 'MouseUp', 'MouseLeftButtonDown', 'MouseLeftButtonUp',
  'PointerPressed', 'PointerReleased', 'PointerMoved', 'PointerEntered',
  'PointerExited', 'PointerCanceled', 'PointerCaptureLost', 'SelectionChanged',
  'TextChanged', 'ValueChanged', 'SizeChanged', 'DataContextChanged', 'Navigated',
  'ItemClick', 'Opened', 'Completed', 'Invoked', 'Submitted', 'Tick',
]);

export function extractXaml(source: string): ExtractedFileAst {
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const symbols: SymbolInput[] = [];
  const refs: SymbolRefInput[] = [];
  const stack: Array<{ tag: string; symbols: SymbolInput[] }> = [];
  const locate = lineLocator(text);
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g;
  let comment: { end: number; text: string } | undefined;

  for (const token of text.matchAll(tokens)) {
    const [tagText, closing, tag, body] = token;
    if (!tag) {
      comment = tagText.startsWith('<!--')
        ? { end: token.index + tagText.length, text: cleanComment(tagText) }
        : undefined;
      continue;
    }
    const { row } = locate(token.index);
    const docstring = comment && /^[ \t]*(?:\n[ \t]*)?$/.test(text.slice(comment.end, token.index))
      ? comment.text : undefined;
    comment = undefined;
    if (closing) {
      const frame = stack.at(-1);
      if (frame?.tag === tag) {
        stack.pop();
        for (const symbol of frame.symbols) symbol.endLine = row + 1;
      }
      continue;
    }

    const elementSymbols: SymbolInput[] = [];
    const attributes = [...body.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)];
    for (const attr of attributes) {
      const [, key, doubleQuoted, singleQuoted] = attr;
      const name = doubleQuoted ?? singleQuoted;
      const isClass = key === 'x:Class';
      const isElement = key === 'x:Name' || key === 'Name';
      const event = key.split('.').at(-1)!.replace(/^Preview/, '');
      const isHandler = XAML_EVENTS.has(event) && /^\w+$/.test(name);
      if (!name || (!isClass && !isElement && !isHandler)) continue;
      const position = locate(token.index + 1 + tag.length + attr.index);
      const symbol: SymbolInput = {
        name,
        qualifiedName: name,
        kind: isClass ? 'class' : isElement ? 'element' : 'event',
        signature: tagText.replace(/\s+/g, ' ').slice(0, 160),
        docstring: isHandler ? undefined : docstring,
        isExported: !isHandler,
        startLine: isHandler ? position.row + 1 : row + 1,
        endLine: position.row + 1,
      };
      symbols.push(symbol);
      if (isHandler) {
        refs.push({
          symbolName: name,
          lineNo: position.row + 1,
          colNo: position.column + 1,
          snippet: lines[position.row].trim().slice(0, 160),
        });
      } else {
        elementSymbols.push(symbol);
      }
    }
    const endLine = locate(token.index + tagText.length - 1).row + 1;
    for (const symbol of elementSymbols) symbol.endLine = endLine;
    if (!/\/\s*>$/.test(tagText)) stack.push({ tag, symbols: elementSymbols });
  }
  return { symbols, refs, lineCount: lines.length };
}

/**
 * Extracts Markdown heading sections (`#`..`######`) outside fenced code blocks
 * as navigable `section` symbols with exact `startLine..endLine` spans.
 */
export function extractMarkdown(source: string): ExtractedFileAst {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const symbols: SymbolInput[] = [];
  const stack: Array<{ level: number; sym: SymbolInput }> = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (!match) continue;

    const level = match[1].length;
    const title = match[2];
    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop()!.sym.endLine = lineNo - 1;
    }

    const sym: SymbolInput = {
      name: title,
      qualifiedName: title,
      kind: 'section',
      signature: trimmed.slice(0, 160),
      isExported: level <= 2,
      startLine: lineNo,
      endLine: lines.length,
    };
    symbols.push(sym);
    stack.push({ level, sym });
  }

  return { symbols, refs: [], lineCount: lines.length };
}
