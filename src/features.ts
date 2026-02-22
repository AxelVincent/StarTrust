import type {
  StargazerRaw,
  UserFeatures,
  NormalizedFeatures,
} from "./types.js";

/**
 * Extracts raw features from a GitHub stargazer profile.
 */
export function extractFeatures(user: StargazerRaw): UserFeatures {
  const createdAt = new Date(user.createdAt);
  const now = new Date();
  const accountAgeDays = Math.floor(
    (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60 * 24)
  );

  const hasBio = user.bio !== null && user.bio.trim().length > 0;
  const hasLocation = user.location !== null && user.location.trim().length > 0;
  const profileParts = [hasBio, hasLocation];
  const profileCompletenessScore =
    profileParts.filter(Boolean).length / profileParts.length;

  const cc = user.contributionsCollection;
  const commitContributions = cc.totalCommitContributions;
  const prContributions = cc.totalPullRequestContributions;
  const issueContributions = cc.totalIssueContributions;
  const reviewContributions = cc.totalPullRequestReviewContributions;
  const privateContributions = cc.restrictedContributionsCount;
  const totalContributions =
    commitContributions +
    prContributions +
    issueContributions +
    reviewContributions +
    privateContributions;

  const followerFollowingRatio =
    user.followers.totalCount / (user.following.totalCount + 1);

  const repoNodes = user.topRepos?.nodes ?? [];
  const repoStarSum = repoNodes.reduce((sum, r) => sum + r.stargazerCount, 0);
  const originalRepoCount = repoNodes.filter((r) => !r.isFork).length;
  const forkRatio =
    repoNodes.length > 0
      ? repoNodes.filter((r) => r.isFork).length / repoNodes.length
      : 0;

  return {
    login: user.login,
    accountAgeDays,
    followerCount: user.followers.totalCount,
    followingCount: user.following.totalCount,
    publicRepoCount: user.repositories.totalCount,
    profileCompletenessScore,
    socialGraphSize: user.followers.totalCount + user.following.totalCount,
    totalContributions,
    commitContributions,
    prContributions,
    issueContributions,
    reviewContributions,
    privateContributions,
    followerFollowingRatio,
    repoStarSum,
    originalRepoCount,
    forkRatio,
  };
}

/**
 * Normalizes features to 0-1 scale using bounded normalization.
 * All normalization functions are pure with no side effects.
 */
export function normalizeFeatures(features: UserFeatures): NormalizedFeatures {
  const ageScore = Math.min(1, features.accountAgeDays / 365);

  // Activity: log scale — correctly separates 0 from 10 from 100+
  const activityScore = Math.min(
    1,
    Math.log1p(features.totalContributions) / Math.log1p(100)
  );

  // Repos: blend — 40% count + 30% originality + 30% star quality
  const countScore = Math.min(1, features.publicRepoCount / 10);
  const originalityScore = 1 - features.forkRatio;
  const starQualityScore = Math.min(1, features.repoStarSum / 50);
  const repoScore =
    0.4 * countScore + 0.3 * originalityScore + 0.3 * starQualityScore;

  // Social: blend — 60% graph size + 40% ratio quality
  const graphSizeScore = Math.min(
    1,
    (features.followerCount + features.followingCount) / 20
  );
  const ratioScore = Math.min(1, features.followerFollowingRatio);
  const socialScore = 0.6 * graphSizeScore + 0.4 * ratioScore;

  const profileScore = features.profileCompletenessScore;

  return {
    ageScore,
    activityScore,
    repoScore,
    socialScore,
    profileScore,
  };
}
