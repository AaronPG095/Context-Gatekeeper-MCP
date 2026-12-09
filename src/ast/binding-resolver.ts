import type { AddRef } from './syntax.js';
import type Parser from 'web-tree-sitter';
import type { SymbolInput, SymbolRefInput } from '../store/symbols.js';
import { csharpBindingResolver } from './bindings/csharp.js';
import { goIndexAdapter } from './bindings/go.js';
import { pythonBindingResolver } from './bindings/python.js';
import { rustBindingResolver } from './bindings/rust.js';
import {
  createRelativeModuleResolver, createTypeScriptResolver, extractTypeScriptBindings, isTypeScript,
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

interface ImportFile { rel_path: string; lang: string; imports: string | null }

export interface LanguageIndexAdapter extends BindingResolver {
  invalidatesOn?(path: string): boolean;
  createCacheKey?(rootDir: string): (path: string) => string | undefined;
  extractSymbols?(root: Parser.SyntaxNode, lines: string[], symbols: SymbolInput[], addRef: AddRef): void;
  extract(root: Parser.SyntaxNode, lines: string[], refs: SymbolRefInput[], symbols: SymbolInput[], cacheKey?: string): BindingMetadata;
  resolveImports?(files: ImportFile[]): Array<[number, string]>;
}

const typeScript: LanguageIndexAdapter = {
  languages: ['typescript', 'tsx'],
  declarationQueries: true,
  extract: extractTypeScriptBindings,
  resolveImports(files) {
    const typed = new Set(files.filter((file) => isTypeScript(file.lang)).map((file) => file.rel_path));
    const resolve = createRelativeModuleResolver(typed, new Set(files.map((file) => file.rel_path)));
    return files.flatMap((file, index) => {
      if (!file.imports) return [];
      return (JSON.parse(file.imports) as string[]).flatMap((source): Array<[number, string]> => {
        const paths = resolve(file.rel_path, source, file.lang === 'javascript');
        return paths.length === 1 ? [[index, paths[0]]] : [];
      });
    });
  },
  prepare(files, paths) {
    const resolve = createTypeScriptResolver(new Map(files.flatMap((file) => 'named' in file.metadata
      ? [[file.path, { exports: file.metadata, declarations: file.declarations }] as const] : [])), paths);
    return (from, target) => typeof target === 'number' || !('tiers' in target) ? resolve(from, target) : null;
  },
};

const javaScript: LanguageIndexAdapter = {
  ...typeScript,
  languages: ['javascript'],
  declarationQueries: false,
};

const adapters: LanguageIndexAdapter[] = [typeScript, javaScript, pythonBindingResolver, goIndexAdapter, rustBindingResolver, csharpBindingResolver];
const byLanguage = new Map(
  adapters.flatMap((resolver) => resolver.languages.map((language) => [language, resolver] as const)),
);

export function bindingResolverFor(language: string | undefined): BindingResolver | undefined {
  return languageIndexAdapterFor(language);
}

export function languageIndexAdapterFor(language: string | undefined): LanguageIndexAdapter | undefined {
  return language === undefined ? undefined : byLanguage.get(language);
}

export function invalidatesLanguageIndex(path: string): boolean {
  return adapters.some((adapter) => adapter.invalidatesOn?.(path));
}

export function resolveIndexImports(files: ImportFile[]): Array<[number, string]> {
  const resolvers = new Set(adapters.map((adapter) => adapter.resolveImports));
  return [...resolvers].flatMap((resolve) => resolve?.(files) ?? []);
}
