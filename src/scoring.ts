import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Weights,
  UserFeatures,
  NormalizedFeatures,
  TrustResult,
  TrustFlag,
} from "./types.js";
import { WeightsSchema } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Loads and validates weights from the config file.
 */
export function loadWeights(configPath?: string): Weights {
  const path =
    configPath ?? resolve(__dirname, "..", "config", "default-weights.json");
  const raw = readFileSync(path, "utf-8");
  const parsed: unknown = JSON.parse(raw);
  return WeightsSchema.parse(parsed);
}

/**
 * Computes the weighted trust score (0-100) from normalized features.
 * Pure function with no side effects.
 */
export function computeTrustScore(
  normalized: NormalizedFeatures,
  weights: Weights
): number {
  const weightedSum =
    normalized.ageScore * weights.age +
    normalized.activityScore * weights.activity +
    normalized.repoScore * weights.repos +
    normalized.socialScore * weights.social +
    normalized.profileScore * weights.profile;

  return Math.round(weightedSum * 100);
}

/**
 * Determines flags for a user based on their features.
 * Flags are informational only, not factored into the score.
 */
export function computeFlags(features: UserFeatures): TrustFlag[] {
  const flags: TrustFlag[] = [];

  if (features.accountAgeDays < 30) {
    flags.push("new_account");
  }
  if (features.publicRepoCount === 0) {
    flags.push("no_repos");
  }
  if (features.profileCompletenessScore === 0) {
    flags.push("empty_profile");
  }
  if (features.totalContributions === 0) {
    flags.push("no_contributions");
  }
  if (
    features.followingCount > 50 &&
    features.followerFollowingRatio < 0.1
  ) {
    flags.push("suspicious_ratio");
  }

  return flags;
}

/**
 * Produces a complete trust result for a user.
 */
export function scoreSingleUser(
  features: UserFeatures,
  normalized: NormalizedFeatures,
  weights: Weights
): TrustResult {
  return {
    login: features.login,
    trustScore: computeTrustScore(normalized, weights),
    features,
    normalized,
    flags: computeFlags(features),
  };
}
