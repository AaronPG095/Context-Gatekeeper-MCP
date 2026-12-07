import type Parser from 'web-tree-sitter';
import type { SymbolInput, SymbolRefInput } from '../../store/symbols.js';
import type { BindingFile, BindingResolver } from '../binding-resolver.js';

export type Node = Parser.SyntaxNode;
export const field = (node: Node, name: string) => node.childForFieldName(name);

export interface Lookup {
  source: string;
  names: string[];
  exported?: boolean;
}

// Each tier is a set of equally plausible candidates. Ambiguous tiers stop lookup.
export interface StaticTarget {
  tiers: Lookup[][];
  space?: 'type' | 'value';
}

export interface StaticBindings {
  entries: Array<{ names: string[]; offset: number; exported: boolean; type: boolean; source?: string }>;
  packageName?: string;
  importPath?: string;
  externalModules?: string[][];
  globalUsings?: string[];
}

export type StaticFile = BindingFile & { metadata: StaticBindings };
export type LookupKeys = (from: string, lookup: Lookup) => string[][];

export interface Scope<T> {
  parent?: Scope<T>;
  bindings: Map<string, Array<{ value: T | null; starts: number }>>;
}

export function scope<T>(parent?: Scope<T>): Scope<T> {
  return { parent, bindings: new Map() };
}

export function bind<T>(owner: Scope<T>, name: string, value: T | null, starts = 0): void {
  const entries = owner.bindings.get(name) ?? [];
  entries.push({ value, starts });
  owner.bindings.set(name, entries);
}

export function visible<T>(owner: Scope<T>, name: string, offset: number): T | null | undefined {
  for (let current: Scope<T> | undefined = owner; current; current = current.parent) {
    const active = current.bindings.get(name)?.filter((entry) => entry.starts <= offset);
    if (active?.length) {
      const last = active.at(-1)!;
      return active.length === 1 || last.starts > active[active.length - 2].starts ? last.value : null;
    }
  }
}

export function simplePath(node: Node | null, separators: RegExp): string[] | undefined {
  if (!node) return;
  const parts = node.text.trim().split(separators);
  if (parts.every((part) => /^@?(?:r#)?[\p{L}_][\p{L}\p{M}\p{N}_]*$/u.test(part))) return parts;
}

export function declarationSpan(node: Node, name: Node) {
  return { name: name.startIndex, start: node.startIndex, end: node.endIndex };
}

export function collectBindings(lines: string[], refs: SymbolRefInput[], symbols: SymbolInput[]) {
  const entries: StaticBindings['entries'] = [];
  const declarations = new Map(symbols.flatMap((symbol) => symbol.declaration
    ? [[symbol.declaration.name, symbol] as const] : []));
  const refKey = (name: string, line: number, column: number) => JSON.stringify([name, line, column]);
  const bySite = new Map(refs.map((ref) => [refKey(ref.symbolName, ref.lineNo, ref.colNo), ref]));
  return {
    entries,
    declare(name: Node | null, names: string[], type: boolean, source?: string) {
      if (!name) return false;
      const symbol = declarations.get(name.startIndex);
      if (!symbol) return false;
      entries.push({ names, offset: name.startIndex, exported: symbol.isExported, type, source });
      return true;
    },
    reference(site: Node, anchor: Node, name: string, target: StaticTarget, call: boolean) {
      if (!target.tiers.some((tier) => tier.length)) return;
      const lineNo = anchor.startPosition.row + 1;
      const colNo = anchor.startPosition.column + 1;
      const key = refKey(name, lineNo, colNo);
      let ref = bySite.get(key);
      if (!ref) {
        ref = {
          symbolName: name, lineNo, colNo, scopedOnly: true,
          snippet: (lines[lineNo - 1] ?? '').trim().slice(0, 160),
        };
        bySite.set(key, ref);
        refs.push(ref);
      }
      ref.bindingTarget = target;
      ref.bindingOffset = site.startIndex;
      if (call) ref.callOffset = site.startIndex;
    },
  };
}

export function staticResolver(
  language: string,
  extract: BindingResolver['extract'],
  keysFor: (files: StaticFile[]) => {
    declarationKeys: (file: StaticFile, names: string[], source?: string) => string[][];
    lookupKeys: LookupKeys;
  },
): BindingResolver {
  return {
    languages: [language],
    declarationQueries: true,
    extract,
    prepare(inputs) {
      const files = inputs.filter((file): file is StaticFile => 'entries' in file.metadata);
      const { declarationKeys, lookupKeys } = keysFor(files);
      const index = new Map<string, Array<{ id: number; exported: boolean; type: boolean }>>();
      for (const file of files) {
        for (const entry of file.metadata.entries) {
          const id = file.declarations.get(entry.offset);
          if (id === undefined) continue;
          for (const parts of declarationKeys(file, entry.names, entry.source)) {
            const key = JSON.stringify(parts);
            const declarations = index.get(key) ?? [];
            declarations.push({ id, exported: entry.exported, type: entry.type });
            index.set(key, declarations);
          }
        }
      }
      return (from, target) => {
        if (typeof target === 'number' || !('tiers' in target)) return null;
        for (const tier of target.tiers) {
          const matches = new Set<number>();
          for (const lookup of tier) {
            for (const parts of lookupKeys(from, lookup)) {
              for (const entry of index.get(JSON.stringify(parts)) ?? []) {
                if ((!lookup.exported || entry.exported) &&
                  (target.space === undefined || entry.type === (target.space === 'type'))) matches.add(entry.id);
              }
            }
          }
          if (matches.size) return matches.size === 1 ? matches.values().next().value! : null;
        }
        return null;
      };
    },
  };
}
