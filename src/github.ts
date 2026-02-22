import { GraphQLClient, gql } from "graphql-request";
import pLimit from "p-limit";
import type { StargazerEdge, StargazerRaw } from "./types.js";

const GITHUB_GRAPHQL_ENDPOINT = "https://api.github.com/graphql";
const GITHUB_REST_BASE = "https://api.github.com";
const CONCURRENCY_LIMIT = 2;
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 10_000;
const REQUEST_GAP_MS = 500;
const PAGE_SIZE = 100;
const GRAPHQL_USER_BATCH_SIZE = 15;
const MAX_STARGAZER_PAGE = 400; // GitHub REST API pagination limit

export function createGitHubClient(token: string): GraphQLClient {
  return new GraphQLClient(GITHUB_GRAPHQL_ENDPOINT, {
    headers: { authorization: `bearer ${token}` },
  });
}

interface RateLimitError {
  response?: {
    status?: number;
    headers?: Map<string, string> | Record<string, string>;
  };
  message?: string;
}

function isRateLimited(error: unknown): boolean {
  const err = error as RateLimitError;
  const status = err?.response?.status;
  if (status === 403 || status === 429) return true;
  if (typeof err?.message === "string" && err.message.includes("rate limit"))
    return true;
  return false;
}

function getRetryAfterMs(error: unknown): number | null {
  const err = error as RateLimitError;
  const headers = err?.response?.headers;
  if (!headers) return null;
  const value =
    headers instanceof Map
      ? headers.get("retry-after")
      : (headers as Record<string, string>)["retry-after"];
  if (!value) return null;
  const seconds = parseInt(value, 10);
  return Number.isFinite(seconds) ? seconds * 1000 : null;
}

async function withRetry<T>(
  fn: () => Promise<T>,
  retries: number = MAX_RETRIES
): Promise<T> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      if (!isRateLimited(error) || attempt === retries) {
        throw error;
      }
      const retryAfter = getRetryAfterMs(error);
      const delay = retryAfter ?? BASE_DELAY_MS * Math.pow(2, attempt);
      const delaySec = Math.round(delay / 1000);
      process.stderr.write(
        `  Rate limited — retrying in ${delaySec}s (attempt ${attempt + 1}/${retries})\n`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error("Unreachable");
}

// --- Stargazer Count (GraphQL) ---

const STARGAZER_COUNT_QUERY = gql`
  query StargazerCount($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      stargazerCount
    }
  }
`;

interface StargazerCountResponse {
  repository: {
    stargazerCount: number;
  } | null;
}

export async function fetchStargazerCount(
  client: GraphQLClient,
  owner: string,
  name: string
): Promise<number> {
  const data = await withRetry(() =>
    client.request<StargazerCountResponse>(STARGAZER_COUNT_QUERY, {
      owner,
      name,
    })
  );
  if (!data.repository) {
    throw new Error(`Repository ${owner}/${name} not found`);
  }
  return data.repository.stargazerCount;
}

// --- REST: Fetch stargazer logins from a specific page (random access) ---

async function fetchStargazerLoginsREST(
  token: string,
  owner: string,
  name: string,
  page: number // 1-indexed
): Promise<string[]> {
  return withRetry(async () => {
    const url = `${GITHUB_REST_BASE}/repos/${owner}/${name}/stargazers?page=${page}&per_page=${PAGE_SIZE}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!res.ok) {
      const body = await res.text();
      const error: RateLimitError = {
        response: { status: res.status },
        message: body,
      };
      throw error;
    }
    const data = (await res.json()) as Array<{ login: string }>;
    return data.map((u) => u.login);
  });
}

// --- GraphQL: Batch fetch user details ---

const USER_DETAIL_FIELDS = `
  login
  createdAt
  followers { totalCount }
  following { totalCount }
  repositories { totalCount }
  bio
  location
  avatarUrl
  contributionsCollection {
    totalCommitContributions
    totalPullRequestContributions
    totalIssueContributions
    totalPullRequestReviewContributions
    restrictedContributionsCount
  }
`;

async function fetchUserDetailsBatch(
  client: GraphQLClient,
  logins: string[]
): Promise<StargazerRaw[]> {
  if (logins.length === 0) return [];

  // Sanitize logins to prevent GraphQL injection
  const safeLogins = logins.filter((l) =>
    /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(l)
  );
  if (safeLogins.length === 0) return [];

  const parts = safeLogins.map(
    (login, i) => `u${i}: user(login: "${login}") { ${USER_DETAIL_FIELDS} }`
  );
  const query = `{ ${parts.join("\n")} }`;

  return withRetry(async () => {
    const data = await client.request<Record<string, StargazerRaw | null>>(
      query
    );
    return Object.values(data).filter((u): u is StargazerRaw => u !== null);
  });
}

// --- Main: Fetch stargazers by page indices ---

export async function fetchStargazersByPageIndices(
  client: GraphQLClient,
  token: string,
  owner: string,
  name: string,
  pageIndices: number[], // 0-indexed
  onProgress?: (fetched: number, total: number) => void,
  onDetailProgress?: (fetched: number, total: number) => void
): Promise<StargazerEdge[]> {
  const limit = pLimit(CONCURRENCY_LIMIT);
  let fetched = 0;
  const total = pageIndices.length;

  // Phase 1: REST — fetch logins from each sampled page (random access, no cursor traversal)
  const loginsByPage: string[][] = [];
  const pagePromises = pageIndices.map((pageIdx, arrayIdx) =>
    limit(async () => {
      await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
      const logins = await fetchStargazerLoginsREST(
        token,
        owner,
        name,
        pageIdx + 1 // REST uses 1-indexed pages
      );
      loginsByPage[arrayIdx] = logins;
      fetched++;
      onProgress?.(fetched, total);
    })
  );
  await Promise.all(pagePromises);

  // Flatten and deduplicate
  const allLogins = [...new Set(loginsByPage.flat())];

  // Phase 2: GraphQL — batch-fetch user details
  const allUsers: StargazerRaw[] = [];
  const totalBatches = Math.ceil(allLogins.length / GRAPHQL_USER_BATCH_SIZE);
  for (let i = 0; i < allLogins.length; i += GRAPHQL_USER_BATCH_SIZE) {
    await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
    const batch = allLogins.slice(i, i + GRAPHQL_USER_BATCH_SIZE);
    const users = await fetchUserDetailsBatch(client, batch);
    allUsers.push(...users);
    const batchNum = Math.floor(i / GRAPHQL_USER_BATCH_SIZE) + 1;
    onDetailProgress?.(batchNum, totalBatches);
  }

  // Wrap in StargazerEdge shape for downstream compatibility
  return allUsers.map((user, i) => ({
    cursor: `rest-${i}`,
    node: user,
  }));
}

export { PAGE_SIZE, MAX_STARGAZER_PAGE };
