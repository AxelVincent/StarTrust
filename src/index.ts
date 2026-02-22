#!/usr/bin/env tsx

import { execSync } from "node:child_process";
import { Command } from "commander";
import chalk from "chalk";
import { createGitHubClient, fetchStargazerCount, fetchStargazersByPageIndices } from "./github.js";
import { createSamplingPlan, sampleEdges } from "./sampling.js";
import { extractFeatures, normalizeFeatures } from "./features.js";
import { loadWeights, scoreSingleUser } from "./scoring.js";
import { computeStats, renderReport } from "./output.js";
import type { TrustResult } from "./types.js";

// --- Step progress helpers ---

const TOTAL_STEPS = 7;

function stepStart(n: number, label: string): void {
  process.stdout.write(chalk.dim(`\n  [${n}/${TOTAL_STEPS}] `) + label + chalk.dim("..."));
}

function stepProgress(n: number, label: string, current: number, total: number): void {
  process.stdout.write(
    `\r${chalk.dim(`  [${n}/${TOTAL_STEPS}] `)}${label}${chalk.dim("...")} ${chalk.cyan(`${current}/${total}`)}`
  );
}

function stepDone(n: number, label: string, detail?: string): void {
  const suffix = detail ? ` ${chalk.dim("—")} ${detail}` : "";
  process.stdout.write(
    `\r${chalk.green(`  [${n}/${TOTAL_STEPS}]`)} ${label} ${chalk.green("done")}${suffix}\n`
  );
}

const program = new Command();

program
  .name("startrust")
  .description("Analyze GitHub stargazers and compute trust scores")
  .version("0.1.0");

program
  .command("analyze")
  .description("Analyze stargazers of a GitHub repository")
  .argument("<repo>", "Repository in owner/repo format")
  .option("-n, --sample-size <number>", "Number of stargazers to sample", "300")
  .option("-s, --seed <number>", "Random seed for deterministic sampling")
  .option("-t, --threshold <number>", "Low trust score threshold", "30")
  .option("-d, --detailed", "Show detailed report with scoring breakdown and methodology")
  .action(async (repo: string, opts: { sampleSize: string; seed?: string; threshold: string; detailed?: boolean }) => {
    try {
      await runAnalysis(repo, opts);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(chalk.red(`\nError: ${message}`));
      process.exit(1);
    }
  });

program.parse();

async function runAnalysis(
  repo: string,
  opts: { sampleSize: string; seed?: string; threshold: string; detailed?: boolean }
): Promise<void> {
  console.log(chalk.bold.cyan("\n  ★ StarTrust Analysis\n"));

  // --- Step 1: Resolve token ---
  stepStart(1, "Resolving GitHub token");
  const token = resolveGitHubToken();
  if (!token) {
    throw new Error(
      "No GitHub token found.\n" +
      "Either set GITHUB_TOKEN or log in with the GitHub CLI: gh auth login"
    );
  }
  stepDone(1, "Resolving GitHub token");

  // Parse repo
  const parts = repo.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Repository must be in "owner/repo" format.');
  }
  const [owner, name] = parts as [string, string];

  // Parse options
  const sampleSize = Math.min(Math.max(1, parseInt(opts.sampleSize, 10) || 300), 1000);
  const seed = opts.seed !== undefined ? parseInt(opts.seed, 10) : undefined;
  const threshold = parseInt(opts.threshold, 10) || 30;

  // Load weights
  const weights = loadWeights();

  // Create client
  const client = createGitHubClient(token);

  // --- Step 2: Fetch stargazer count ---
  stepStart(2, `Fetching stargazer count for ${chalk.bold(`${owner}/${name}`)}`);
  const totalStargazers = await fetchStargazerCount(client, owner, name);
  stepDone(2, "Fetching stargazer count", `${chalk.bold(totalStargazers.toLocaleString())} stargazers`);

  if (totalStargazers === 0) {
    console.log(chalk.yellow("\n  This repository has no stargazers.\n"));
    return;
  }

  // --- Step 3: Create sampling plan ---
  stepStart(3, "Creating sampling plan");
  const plan = createSamplingPlan(totalStargazers, sampleSize, seed);
  stepDone(
    3,
    "Creating sampling plan",
    `${chalk.bold(plan.effectiveSampleSize.toString())} users from ${chalk.bold(plan.pageIndices.length.toString())} pages`
  );

  // --- Step 4: Fetching stargazer pages ---
  stepStart(4, "Fetching stargazer pages");
  const edges = await fetchStargazersByPageIndices(
    client,
    token,
    owner,
    name,
    plan.pageIndices,
    (fetched, total) => {
      stepProgress(4, "Fetching stargazer pages", fetched, total);
      if (fetched === total) {
        stepDone(4, "Fetching stargazer pages", `${chalk.bold(total.toString())} pages`);
        // --- Step 5 starts as soon as pages are done ---
        stepStart(5, "Fetching user details");
      }
    },
    (fetched, total) => {
      stepProgress(5, "Fetching user details", fetched, total);
    }
  );
  stepDone(5, "Fetching user details", `${chalk.bold(edges.length.toString())} profiles`);

  // --- Step 6: Sampling & scoring ---
  stepStart(6, "Sampling and scoring");
  const sampled = sampleEdges(edges, plan.effectiveSampleSize, seed);
  const results: TrustResult[] = sampled.map((edge) => {
    const features = extractFeatures(edge.node);
    const normalized = normalizeFeatures(features);
    return scoreSingleUser(features, normalized, weights);
  });
  stepDone(6, "Sampling and scoring", `${chalk.bold(results.length.toString())} users scored`);

  // --- Step 7: Generating report ---
  stepStart(7, "Generating report");
  const stats = computeStats(results, `${owner}/${name}`, totalStargazers, threshold);
  const report = renderReport(stats, results, opts.detailed ?? false);
  stepDone(7, "Generating report");

  console.log(report);
}

function resolveGitHubToken(): string | undefined {
  // 1. Explicit env var takes priority
  const envToken = process.env["GITHUB_TOKEN"];
  if (envToken) return envToken;

  // 2. Try gh CLI auth token
  try {
    const token = execSync("gh auth token", {
      encoding: "utf-8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (token) return token;
  } catch {
    // gh not installed or not logged in — fall through
  }

  return undefined;
}
