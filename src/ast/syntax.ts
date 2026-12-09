import type Parser from 'web-tree-sitter';

export type SyntaxNode = Parser.SyntaxNode;
export type AddRef = (name: string | undefined, node: SyntaxNode, call?: boolean) => void;

export function makeSignature(node: SyntaxNode, lines: string[]): string {
  const firstLine = (lines[node.startPosition.row] ?? '').trim();
  const cleaned = firstLine.replace(/\{\s*$/, '').trim();
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

export function cleanComment(text: string): string {
  return text.replace(/^(?:\/\*+!?|<#|<!--)/, '').replace(/(?:\*\/|#>|-->)$/, '')
    .split('\n')
    .map((line) => line.trim().replace(/^(?:\/\/[/!]?|#|\*)\s?/, '').trim())
    .join('\n')
    .trim();
}

export function leadingComments(node: SyntaxNode): string | undefined {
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
