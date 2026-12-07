const DAMPING = 0.85;
const TOLERANCE = 1e-10;
const MAX_ITERATIONS = 150;

/** Run PageRank on an ordered graph, returning dangling mass to the seed distribution. */
export function personalizedPageRank(
  edges: ReadonlyArray<ReadonlyArray<number>>,
  seeds: ReadonlySet<number>,
): Float64Array {
  const size = edges.length;
  const personalization = Float64Array.from(edges, (_, index) =>
    seeds.size === 0 ? 1 / size : seeds.has(index) ? 1 / seeds.size : 0,
  );
  let scores = personalization.slice();
  let next = new Float64Array(size);

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    let dangling = 0;
    for (let from = 0; from < size; from += 1) {
      if (edges[from].length === 0) dangling += scores[from];
    }

    const restart = 1 - DAMPING + DAMPING * dangling;
    for (let index = 0; index < size; index += 1) {
      next[index] = restart * personalization[index];
    }
    for (let from = 0; from < size; from += 1) {
      const neighbors = edges[from];
      if (neighbors.length === 0 || scores[from] === 0) continue;
      const share = DAMPING * scores[from] / neighbors.length;
      for (const to of neighbors) next[to] += share;
    }

    let difference = 0;
    for (let index = 0; index < size; index += 1) {
      difference += Math.abs(scores[index] - next[index]);
    }
    [scores, next] = [next, scores];
    if (difference < TOLERANCE) break;
  }
  return scores;
}
