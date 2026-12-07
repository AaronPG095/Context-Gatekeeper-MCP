import type Parser from 'web-tree-sitter';
import type { SymbolInput, SymbolRefInput } from '../store/symbols.js';
import { csharpBindingResolver } from './bindings/csharp.js';
import { goBindingResolver } from './bindings/go.js';
import { pythonBindingResolver } from './bindings/python.js';
import { rustBindingResolver } from './bindings/rust.js';
import {
  createTypeScriptResolver, extractModuleImports, extractTypeScriptBindings,
  type TypeScriptExports, type TypeScriptTarget,
} from './typescript-bindings.js';
import type { StaticBindings, StaticTarget } from './bindings/static.js';

export type BindingMetadata = TypeScriptExports | StaticBindings;
export type BindingTarget = TypeScriptTarget | StaticTarget;
export type DeclarationSpan = { name: number; start: number; end: number };

export interface BindingFile {
  path: string;
  lang: string;
  metadata: BindingMetadata;
  declarations: ReadonlyMap<number, number>;
}

export interface BindingResolver {
  languages: readonly string[];
  declarationQueries: boolean;
  extract(root: Parser.SyntaxNode, lines: string[], refs: SymbolRefInput[], symbols: SymbolInput[]): BindingMetadata;
  prepare(files: BindingFile[], indexedPaths: ReadonlySet<string>):
    (from: string, target: BindingTarget) => number | null;
}

const typeScript: BindingResolver = {
  languages: ['typescript', 'tsx'],
  declarationQueries: true,
  extract: extractTypeScriptBindings,
  prepare(files, paths) {
    const resolve = createTypeScriptResolver(new Map(files.flatMap((file) => 'named' in file.metadata
      ? [[file.path, { exports: file.metadata, declarations: file.declarations }] as const] : [])), paths);
    return (from, target) => typeof target === 'number' || !('tiers' in target) ? resolve(from, target) : null;
  },
};

const javaScript: BindingResolver = {
  languages: ['javascript'],
  declarationQueries: false,
  extract: (root) => ({ named: [], stars: [], imports: extractModuleImports(root) }),
  prepare: () => () => null,
};

const resolvers = new Map(
  [typeScript, javaScript, pythonBindingResolver, goBindingResolver, rustBindingResolver, csharpBindingResolver]
    .flatMap((resolver) => resolver.languages.map((language) => [language, resolver] as const)),
);

export function bindingResolverFor(language: string | undefined): BindingResolver | undefined {
  return language === undefined ? undefined : resolvers.get(language);
}
