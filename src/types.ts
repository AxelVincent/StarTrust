import { z } from "zod/v4";

// --- Zod Schemas ---

export const WeightsSchema = z
  .object({
    age: z.number().min(0).max(1),
    activity: z.number().min(0).max(1),
    repos: z.number().min(0).max(1),
    social: z.number().min(0).max(1),
    profile: z.number().min(0).max(1),
  })
  .refine(
    (w) =>
      Math.abs(w.age + w.activity + w.repos + w.social + w.profile - 1) <
      0.001,
    { message: "Weights must sum to 1" }
  );

export type Weights = z.infer<typeof WeightsSchema>;

export const CLIOptionsSchema = z.object({
  sampleSize: z.number().int().min(1).max(1000).default(300),
  seed: z.number().int().optional(),
  threshold: z.number().int().min(0).max(100).default(30),
});

export type CLIOptions = z.infer<typeof CLIOptionsSchema>;

// --- Raw GitHub Data ---

export interface StargazerRaw {
  login: string;
  createdAt: string;
  followers: { totalCount: number };
  following: { totalCount: number };
  repositories: { totalCount: number };
  bio: string | null;
  location: string | null;
  avatarUrl: string;
  contributionsCollection: {
    totalCommitContributions: number;
    totalPullRequestContributions: number;
    totalIssueContributions: number;
    totalPullRequestReviewContributions: number;
    restrictedContributionsCount: number;
  };
  topRepos?: {
    nodes: { stargazerCount: number; isFork: boolean }[] | null;
  };
}

export interface StargazerEdge {
  cursor: string;
  node: StargazerRaw;
}

export interface StargazersPage {
  edges: StargazerEdge[];
  pageInfo: {
    hasNextPage: boolean;
    endCursor: string | null;
  };
  totalCount: number;
}

// --- Feature Extraction ---

export interface UserFeatures {
  login: string;
  accountAgeDays: number;
  followerCount: number;
  followingCount: number;
  publicRepoCount: number;
  profileCompletenessScore: number;
  socialGraphSize: number;
  totalContributions: number;
  commitContributions: number;
  prContributions: number;
  issueContributions: number;
  reviewContributions: number;
  privateContributions: number;
  followerFollowingRatio: number;
  repoStarSum: number;
  originalRepoCount: number;
  forkRatio: number;
}

export interface NormalizedFeatures {
  ageScore: number;
  activityScore: number;
  repoScore: number;
  socialScore: number;
  profileScore: number;
}

// --- Scoring ---

export type TrustFlag =
  | "new_account"
  | "no_repos"
  | "empty_profile"
  | "no_contributions"
  | "suspicious_ratio";

export interface TrustResult {
  login: string;
  trustScore: number;
  features: UserFeatures;
  normalized: NormalizedFeatures;
  flags: TrustFlag[];
}

// --- Report ---

export type TrustGrade = { letter: string; label: string };

export interface ReportStats {
  repo: string;
  totalStargazers: number;
  sampleSize: number;
  mean: number;
  median: number;
  belowThresholdPct: number;
  belowThresholdCount: number;
  threshold: number;
  distribution: Record<string, number>;
  grade: TrustGrade;
}
