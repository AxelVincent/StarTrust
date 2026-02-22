import chalk from "chalk";
import Table from "cli-table3";
import type { TrustResult, ReportStats, TrustGrade } from "./types.js";

const BUCKETS = ["0-20", "21-40", "41-60", "61-80", "81-100"] as const;
const BAR_MAX_WIDTH = 40;

function bucketKey(score: number): string {
  if (score <= 20) return "0-20";
  if (score <= 40) return "21-40";
  if (score <= 60) return "41-60";
  if (score <= 80) return "61-80";
  return "81-100";
}

function bucketColor(bucket: string): (text: string) => string {
  switch (bucket) {
    case "0-20":
      return chalk.red;
    case "21-40":
      return chalk.yellow;
    case "41-60":
      return chalk.yellow;
    case "61-80":
      return chalk.cyan;
    case "81-100":
      return chalk.green;
    default:
      return chalk.white;
  }
}

function computeGrade(mean: number, suspiciousPct: number): TrustGrade {
  if (mean >= 70 && suspiciousPct < 5)
    return { letter: "A", label: "Highly Organic" };
  if (mean >= 55 && suspiciousPct < 15)
    return { letter: "B", label: "Mostly Organic" };
  if (mean >= 40 && suspiciousPct < 30)
    return { letter: "C", label: "Mixed Signals" };
  if (mean >= 25) return { letter: "D", label: "Suspicious" };
  return { letter: "F", label: "Likely Artificial" };
}

function gradeColor(letter: string): (text: string) => string {
  switch (letter) {
    case "A":
      return chalk.green;
    case "B":
      return chalk.cyan;
    case "C":
      return chalk.yellow;
    case "D":
      return chalk.red;
    case "F":
      return chalk.bgRed.white;
    default:
      return chalk.white;
  }
}

function scoreLabel(score: number): string {
  if (score >= 80) return chalk.green("Excellent");
  if (score >= 60) return chalk.cyan("Good");
  if (score >= 40) return chalk.yellow("Moderate");
  if (score >= 20) return chalk.red("Poor");
  return chalk.red("Very Poor");
}

function colorScore(score: number): string {
  if (score < 30) return chalk.red(score.toString());
  if (score < 60) return chalk.yellow(score.toString());
  return chalk.green(score.toString());
}

/**
 * Computes report statistics from trust results.
 */
export function computeStats(
  results: TrustResult[],
  repo: string,
  totalStargazers: number,
  threshold: number
): ReportStats {
  const scores = results.map((r) => r.trustScore).sort((a, b) => a - b);
  const sum = scores.reduce((acc, s) => acc + s, 0);
  const mean = scores.length > 0 ? sum / scores.length : 0;

  let median: number;
  if (scores.length === 0) {
    median = 0;
  } else if (scores.length % 2 === 0) {
    median =
      (scores[scores.length / 2 - 1]! + scores[scores.length / 2]!) / 2;
  } else {
    median = scores[Math.floor(scores.length / 2)]!;
  }

  const belowThresholdCount = scores.filter((s) => s < threshold).length;
  const belowThresholdPct =
    scores.length > 0 ? (belowThresholdCount / scores.length) * 100 : 0;

  const distribution: Record<string, number> = {};
  for (const bucket of BUCKETS) {
    distribution[bucket] = 0;
  }
  for (const score of scores) {
    const key = bucketKey(score);
    distribution[key] = (distribution[key] ?? 0) + 1;
  }

  const roundedMean = Math.round(mean * 10) / 10;
  const roundedPct = Math.round(belowThresholdPct * 10) / 10;
  const grade = computeGrade(roundedMean, roundedPct);

  return {
    repo,
    totalStargazers,
    sampleSize: results.length,
    mean: roundedMean,
    median: Math.round(median * 10) / 10,
    belowThresholdPct: roundedPct,
    belowThresholdCount,
    threshold,
    distribution,
    grade,
  };
}

function renderBar(count: number, max: number, colorFn: (s: string) => string): string {
  if (max === 0) return "";
  const width = Math.round((count / max) * BAR_MAX_WIDTH);
  return colorFn("\u2588".repeat(width));
}

/**
 * Renders the full terminal report.
 */
export function renderReport(
  stats: ReportStats,
  results: TrustResult[],
  detailed: boolean = false
): string {
  const lines: string[] = [];
  const { grade } = stats;
  const colorFn = gradeColor(grade.letter);

  // --- Header banner ---
  const repoText = `  \u2605 StarTrust: ${stats.repo}`;
  const gradeText = `  Trust Grade: ${grade.letter}  (${grade.label})`;
  const countText = `  ${stats.totalStargazers.toLocaleString()} stars \u00b7 ${stats.sampleSize} sampled`;
  const innerWidth = Math.max(repoText.length, gradeText.length, countText.length) + 2;

  lines.push("");
  lines.push(colorFn(`  \u250c${ "\u2500".repeat(innerWidth)}\u2510`));
  lines.push(colorFn(`  \u2502${repoText.padEnd(innerWidth)}\u2502`));
  lines.push(colorFn(`  \u2502${gradeText.padEnd(innerWidth)}\u2502`));
  lines.push(colorFn(`  \u2502${countText.padEnd(innerWidth)}\u2502`));
  lines.push(colorFn(`  \u2514${"\u2500".repeat(innerWidth)}\u2518`));
  lines.push("");

  // --- Trust Score Summary ---
  lines.push(chalk.bold("  Trust Score Summary"));
  lines.push(chalk.dim("  \u2500".repeat(40)));
  lines.push(`  Mean:       ${colorScore(stats.mean)}  ${scoreLabel(stats.mean)}`);
  lines.push(`  Median:     ${colorScore(stats.median)}  ${scoreLabel(stats.median)}`);
  lines.push(
    `  Suspicious: ${chalk.yellow(`${stats.belowThresholdCount}/${stats.sampleSize}`)} ${chalk.dim(`(${stats.belowThresholdPct}%)`)}`
  );
  lines.push("");

  // --- Color-coded distribution ---
  lines.push(chalk.bold("  Score Distribution"));
  lines.push(chalk.dim("  \u2500".repeat(40)));

  const maxCount = Math.max(...Object.values(stats.distribution));
  for (const bucket of BUCKETS) {
    const count = stats.distribution[bucket] ?? 0;
    const pct =
      stats.sampleSize > 0
        ? ((count / stats.sampleSize) * 100).toFixed(1)
        : "0.0";
    const colorFnBucket = bucketColor(bucket);
    const bar = renderBar(count, maxCount, colorFnBucket);
    lines.push(
      `  ${bucket.padStart(6)} \u2502 ${bar} ${colorFnBucket(count.toString())} ${chalk.dim(`(${pct}%)`)}`
    );
  }
  lines.push("");

  // --- Suspicious accounts table ---
  const lowest = [...results]
    .sort((a, b) => a.trustScore - b.trustScore)
    .slice(0, 20);

  if (lowest.length > 0) {
    lines.push(chalk.bold("  Suspicious Accounts (Bottom 20)"));
    lines.push(chalk.dim("  \u2500".repeat(40)));
    lines.push("");

    const head = [
      chalk.bold("Login"),
      chalk.bold("Score"),
      chalk.bold("Repos"),
      chalk.bold("Followers"),
      chalk.bold("Activity"),
      chalk.bold("Flags"),
    ];
    const colWidths = [25, 10, 10, 12, 10, 30];

    if (detailed) {
      head.push(
        chalk.bold("Age"),
        chalk.bold("Actvty"),
        chalk.bold("Repos"),
        chalk.bold("Social"),
        chalk.bold("Profile")
      );
      colWidths.push(8, 8, 8, 8, 9);
    }

    const table = new Table({
      head,
      style: { head: [], border: [] },
      colWidths,
    });

    for (const r of lowest) {
      const row: string[] = [
        r.login,
        colorScore(r.trustScore),
        r.features.publicRepoCount.toString(),
        r.features.followerCount.toString(),
        r.features.totalContributions.toString(),
        r.flags.length > 0 ? chalk.yellow(r.flags.join(", ")) : chalk.dim("-"),
      ];

      if (detailed) {
        row.push(
          colorScore(Math.round(r.normalized.ageScore * 100)),
          colorScore(Math.round(r.normalized.activityScore * 100)),
          colorScore(Math.round(r.normalized.repoScore * 100)),
          colorScore(Math.round(r.normalized.socialScore * 100)),
          colorScore(Math.round(r.normalized.profileScore * 100))
        );
      }

      table.push(row);
    }

    lines.push(table.toString());
    lines.push("");
  }

  // --- Detailed mode sections ---
  if (detailed) {
    // Methodology
    lines.push(chalk.bold("  How Scoring Works"));
    lines.push(chalk.dim("  \u2500".repeat(40)));
    lines.push("  Each stargazer is scored on five factors (current weights from config):");
    lines.push("");
    lines.push(
      `  ${chalk.bold("Factor".padEnd(11))}${chalk.bold("Weight".padEnd(8))}${chalk.bold("What it measures".padEnd(32))}${chalk.bold("Max score at")}`
    );
    lines.push(
      `  ${"Age".padEnd(11)}${"15%".padEnd(8)}${"Account age in days".padEnd(32)}${"\u2265 365 days"}`
    );
    lines.push(
      `  ${"Activity".padEnd(11)}${"35%".padEnd(8)}${"Commits + PRs + issues + reviews".padEnd(32)}${"\u2265 100 contributions"}`
    );
    lines.push(
      `  ${"Repos".padEnd(11)}${"15%".padEnd(8)}${"Count + originality + stars".padEnd(32)}${"\u2265 10 repos, low fork%"}`
    );
    lines.push(
      `  ${"Social".padEnd(11)}${"20%".padEnd(8)}${"Graph size + follower ratio".padEnd(32)}${"\u2265 20, ratio \u2265 1.0"}`
    );
    lines.push(
      `  ${"Profile".padEnd(11)}${"15%".padEnd(8)}${"Bio and location filled in".padEnd(32)}${"Both present"}`
    );
    lines.push("");
    lines.push("  The final score is the weighted sum scaled to 0-100.");
    lines.push("  Flags (new_account, no_repos, empty_profile, no_contributions, suspicious_ratio)");
    lines.push("  are informational only.");
    lines.push("");

    // Interpretation
    lines.push(chalk.bold("  Interpretation"));
    lines.push(chalk.dim("  \u2500".repeat(40)));
    lines.push(renderInterpretation(stats));
    lines.push("");
  }

  return lines.join("\n");
}

function renderInterpretation(stats: ReportStats): string {
  const { mean, belowThresholdPct, sampleSize, distribution, grade } = stats;

  // Compute above-60 percentage
  const above60 =
    (distribution["61-80"] ?? 0) + (distribution["81-100"] ?? 0);
  const above60Pct =
    sampleSize > 0 ? ((above60 / sampleSize) * 100).toFixed(1) : "0.0";

  // Determine distribution shape
  const below40 =
    (distribution["0-20"] ?? 0) + (distribution["21-40"] ?? 0);
  let shape: string;
  if (above60 > below40 * 2) {
    shape = "right-skewed";
  } else if (below40 > above60 * 2) {
    shape = "left-skewed";
  } else {
    shape = "roughly symmetric";
  }

  // Tone based on grade
  let tone: string;
  switch (grade.letter) {
    case "A":
      tone = `this repository's stars appear highly organic. The distribution is ${shape} with ${above60Pct}% of users scoring above 60, indicating a predominantly genuine audience.`;
      break;
    case "B":
      tone = `this repository's stars appear mostly organic. The distribution is ${shape} with ${above60Pct}% of users scoring above 60, suggesting a largely authentic audience with some noise.`;
      break;
    case "C":
      tone = `this repository shows mixed signals. The distribution is ${shape} with ${above60Pct}% of users scoring above 60. Further investigation may be warranted.`;
      break;
    case "D":
      tone = `this repository's stars look suspicious. The distribution is ${shape} with only ${above60Pct}% of users scoring above 60, suggesting a significant portion of inorganic activity.`;
      break;
    default:
      tone = `this repository's stars appear largely artificial. The distribution is ${shape} with only ${above60Pct}% of users scoring above 60, indicating widespread inorganic starring.`;
      break;
  }

  return `  With a mean trust score of ${mean} and ${belowThresholdPct}% of sampled stargazers\n  scoring below ${stats.threshold}, ${tone}`;
}
