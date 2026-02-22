import seedrandom from "seedrandom";
import { PAGE_SIZE, MAX_STARGAZER_PAGE } from "./github.js";

export interface SamplingPlan {
  pageIndices: number[];
  totalPages: number;
  effectiveSampleSize: number;
}

/**
 * Determines which pages of stargazers to fetch for a representative sample.
 *
 * Given the total number of stargazers and desired sample size,
 * selects pages using a seeded RNG for deterministic results.
 */
export function createSamplingPlan(
  totalStargazers: number,
  sampleSize: number,
  seed?: number
): SamplingPlan {
  const effectiveSampleSize = Math.min(sampleSize, totalStargazers);
  const totalPages = Math.min(
    Math.ceil(totalStargazers / PAGE_SIZE),
    MAX_STARGAZER_PAGE
  );

  // If we need all or nearly all pages, just fetch them all
  const pagesNeeded = Math.ceil(effectiveSampleSize / PAGE_SIZE);

  if (pagesNeeded >= totalPages) {
    return {
      pageIndices: Array.from({ length: totalPages }, (_, i) => i),
      totalPages,
      effectiveSampleSize,
    };
  }

  // Use seeded RNG for deterministic page selection
  const rng = seedrandom(seed !== undefined ? String(seed) : undefined);

  // Fisher-Yates shuffle to pick random pages
  const allPages = Array.from({ length: totalPages }, (_, i) => i);
  for (let i = allPages.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [allPages[i], allPages[j]] = [allPages[j]!, allPages[i]!];
  }

  const selectedPages = allPages.slice(0, pagesNeeded).sort((a, b) => a - b);

  return {
    pageIndices: selectedPages,
    totalPages,
    effectiveSampleSize,
  };
}

/**
 * After fetching all edges from selected pages, trim to exactly
 * the desired sample size using seeded random selection.
 */
export function sampleEdges<T>(
  edges: T[],
  sampleSize: number,
  seed?: number
): T[] {
  if (edges.length <= sampleSize) return edges;

  const rng = seedrandom(seed !== undefined ? `sample-${seed}` : undefined);
  const indices = Array.from({ length: edges.length }, (_, i) => i);

  // Fisher-Yates shuffle
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j]!, indices[i]!];
  }

  return indices
    .slice(0, sampleSize)
    .sort((a, b) => a - b)
    .map((i) => edges[i]!);
}
