import { describe, expect, it } from 'vitest';
import { personalizedPageRank } from '../src/ast/pagerank.js';

describe('Personalized PageRank', () => {
  it('passes rank along a chain and returns dangling mass to the seed', () => {
    const graph = [[1], [2], [], []];
    const seed = new Set([0]);
    const scores = personalizedPageRank(graph, seed);
    const start = 1 / (1 + 0.85 + 0.85 ** 2);

    expect(scores[0]).toBeCloseTo(start, 9);
    expect(scores[1]).toBeCloseTo(start * 0.85, 9);
    expect(scores[2]).toBeCloseTo(start * 0.85 ** 2, 9);
    expect(scores[3]).toBe(0);
    expect(personalizedPageRank(graph, seed)).toEqual(scores);
  });

  it('converges on a cycle with equal weight on multiple seeds', () => {
    const graph = [[1], [0], []];
    const scores = personalizedPageRank(graph, new Set([2, 0]));
    expect(scores[0]).toBeCloseTo(1 / (1.15 * 1.85), 9);
    expect(scores[1]).toBeCloseTo(0.85 * scores[0], 9);
    expect(scores[2]).toBeCloseTo(0.15 / 1.15, 9);
    expect(scores[0] + scores[1] + scores[2]).toBeCloseTo(1, 9);
    expect(personalizedPageRank(graph, new Set([0, 2]))).toEqual(scores);
  });
});
