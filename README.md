# StarTrust

Analyze GitHub stargazers and compute trust scores using transparent, configurable heuristics.

StarTrust samples the stargazers of any public GitHub repository and scores each profile on a 0-100 scale. It helps maintainers, investors, and researchers answer a simple question: **how organic are these stars?**

## How It Works

1. Fetches the stargazer list via the GitHub REST API
2. Draws a deterministic random sample (seeded RNG for reproducibility)
3. Fetches detailed profile data via GraphQL (contributions, repos, social graph, profile)
4. Scores each user on a 5-factor model: activity, social, age, repos, and profile completeness
5. Prints a terminal report with an A-F grade, distribution histogram, and flagged accounts

## Installation

Requires **Node.js >= 18** and **pnpm**.

```bash
git clone https://github.com/<your-org>/startrust.git
cd startrust
pnpm install
```

## Authentication

StarTrust needs a GitHub token with read access to public data. It resolves credentials in order:

1. `GITHUB_TOKEN` environment variable
2. `gh auth token` (GitHub CLI)

```bash
export GITHUB_TOKEN=ghp_...
```

## Usage

```bash
# Basic analysis
pnpm start -- analyze facebook/react

# Custom sample size and seed for reproducibility
pnpm start -- analyze torvalds/linux --sample-size 500 --seed 42

# Adjust the low-trust threshold
pnpm start -- analyze denoland/deno --threshold 40

# Detailed report with sub-scores, methodology, and interpretation
pnpm start -- analyze facebook/react --detailed
```

### Options

| Flag | Description | Default |
|---|---|---|
| `-n, --sample-size <number>` | Number of stargazers to sample (max 1000) | 300 |
| `-s, --seed <number>` | Random seed for deterministic sampling | random |
| `-t, --threshold <number>` | Score below which a user is flagged as low-trust (0-100) | 30 |
| `-d, --detailed` | Show detailed report with scoring breakdown and methodology | off |

## Methodology

### Why star auditing matters

GitHub stars are a widely used proxy for project quality and popularity, but they can be purchased. Services sell fake stars at scale, ranging from cheap bot accounts (~$0.02/star) to "premium" aged accounts with bios and repos (~$0.80/star). StarTrust scores each stargazer profile to estimate how likely it is to belong to a real, active developer versus a purchased account.

### The 5-factor model

Each stargazer is scored on five weighted factors. The final trust score is the weighted sum of all normalized factors, scaled to 0-100.

| Factor | Weight | What it measures | Why it matters |
|---|---|---|---|
| **Activity** | 0.35 | Commits, PRs, issues, reviews, private contributions | The strongest signal. Contribution history is extremely difficult and expensive to fake at scale. Even "premium" fake accounts rarely have meaningful commit or PR activity. |
| **Social** | 0.20 | Follower/following graph size and ratio | Real developers accumulate followers organically. Fake accounts often follow many users but are rarely followed back, producing a lopsided ratio. |
| **Age** | 0.15 | Account age in days | Older accounts are less likely to be disposable. However, premium fake accounts can be 1+ years old, so this signal is weighted lower than activity. |
| **Repos** | 0.15 | Public repository count, originality (fork ratio), and star quality | Real developers create original repositories. Fake accounts either have zero repos or mostly forks. Star count on their repos indicates genuine usage. |
| **Profile** | 0.15 | Whether bio and location are filled in | A lightweight authenticity check. Empty profiles correlate with bot accounts, though premium fakes often fill these in. |

Weights are configurable in `config/default-weights.json` and must sum to 1.

### Normalization details

Each factor is normalized to a 0&ndash;1 scale before weighting:

- **Activity** uses a logarithmic scale: `min(1, log1p(total) / log1p(100))`. This correctly separates zero-contribution accounts (score 0) from lightly active ones (~10 contributions &rarr; ~0.52) from highly active developers (100+ &rarr; 1.0). The log scale prevents prolific contributors from compressing everyone else into the low range.

- **Social** is a blend of two sub-signals: 60% graph size (`min(1, (followers + following) / 20)`) and 40% follower/following ratio (`min(1, followers / (following + 1))`). The ratio sub-signal penalizes accounts that follow hundreds of users but have few followers &mdash; a pattern common in follow-for-follow star farming networks.

- **Age** uses linear normalization: `min(1, days / 365)`. Accounts older than one year receive the maximum score. This is intentionally generous because age alone is a weak signal.

- **Repos** is a blend of three sub-signals: 40% count (`min(1, repos / 10)`), 30% originality (`1 - forkRatio`), and 30% star quality (`min(1, starSum / 50)`). When detailed repository data is unavailable from the API, originality defaults to 1.0 (assume original) and star quality defaults to 0, making the score count-driven.

- **Profile** is the proportion of profile fields (bio, location) that are filled in: 0, 0.5, or 1.0.

### Grading

The overall repository grade is determined by the mean trust score and the percentage of suspicious accounts (those scoring below the threshold):

| Grade | Label | Condition |
|---|---|---|
| **A** | Highly Organic | Mean &ge; 70 and &lt; 5% suspicious |
| **B** | Mostly Organic | Mean &ge; 55 and &lt; 15% suspicious |
| **C** | Mixed Signals | Mean &ge; 40 and &lt; 30% suspicious |
| **D** | Suspicious | Mean &ge; 25 |
| **F** | Likely Artificial | Everything else |

### Flags

Flags are informational labels attached to profiles. They do not affect the score but highlight specific risk patterns:

| Flag | Condition | What it suggests |
|---|---|---|
| `new_account` | Account younger than 30 days | Could be a throwaway account created for starring |
| `no_repos` | Zero public repositories | No evidence of development activity |
| `empty_profile` | No bio and no location | Minimal effort to appear legitimate |
| `no_contributions` | Zero contributions in the past year | Account exists but shows no development activity |
| `suspicious_ratio` | Following &gt; 50 but follower/following ratio &lt; 0.1 | Follow-for-follow pattern common in star farming networks |

### Limitations

- **Contribution data covers the last year only.** GitHub's `contributionsCollection` returns the past 12 months. A long-time developer who took a year off will show zero contributions.
- **Private contributions are included but opaque.** The `restrictedContributionsCount` field is included in the activity total, which benefits real developers who work on private repos, but the nature of those contributions cannot be verified.
- **Sampling, not census.** StarTrust scores a random sample (default 300), not every stargazer. Results are statistical estimates with sampling variance, especially for repos with fewer than 1,000 stars.
- **Not adversarial-proof.** A sufficiently motivated attacker who creates accounts with real commit history could bypass this model. StarTrust raises the cost of faking, but does not make it impossible.

## Report Output

Every run prints a default report with:

- **Trust grade banner** &mdash; an at-a-glance A-F letter grade (Highly Organic to Likely Artificial) based on mean score and suspicious-account percentage
- **Trust score summary** &mdash; mean, median with interpretive labels (Excellent/Good/Moderate/Poor/Very Poor), and suspicious count
- **Color-coded distribution** &mdash; histogram across five buckets, colored by trust level (red, yellow, cyan, green)
- **Suspicious accounts** &mdash; table of the bottom 20 with login, score, repos, followers, activity, and flags

With `--detailed`, the report additionally shows:

- **Per-user scoring breakdown** &mdash; five extra columns (Age, Actvty, Repos, Social, Profile) showing normalized sub-scores (0-100)
- **Methodology** &mdash; explanation of the five scoring factors, their weights, and what they measure
- **Interpretation** &mdash; a dynamically generated paragraph explaining what the results mean for this specific repository

### Example

```
  ┌──────────────────────────────────────────┐
  │  ★ StarTrust: facebook/react             │
  │  Trust Grade: A  (Highly Organic)        │
  │  231,898 stars · 300 sampled             │
  └──────────────────────────────────────────┘

  Trust Score Summary
  ────────────────────────────────────────
  Mean:       72.3  Excellent
  Median:     78.0  Good
  Suspicious: 11/300 (3.7%)

  Score Distribution
  ────────────────────────────────────────
   0-20 │ ██ 8 (2.7%)
  21-40 │ ████ 16 (5.3%)
  41-60 │ ██████████ 54 (18.0%)
  61-80 │ ████████████████████████████████████ 120 (40.0%)
 81-100 │ ██████████████████████████████████████████ 102 (34.0%)

  Suspicious Accounts (Bottom 20)
  ────────────────────────────────────────

  ┌─────────────────────────┬──────────┬──────────┬────────────┬──────────┬──────────────────────────────┐
  │ Login                   │ Score    │ Repos    │ Followers  │ Activity │ Flags                        │
  ├─────────────────────────┼──────────┼──────────┼────────────┼──────────┼──────────────────────────────┤
  │ ghost-user-1            │ 3        │ 0        │ 0          │ 0        │ new_account, no_repos        │
  │ random-star-42          │ 8        │ 0        │ 0          │ 0        │ no_repos, empty_profile      │
  │ ...                     │ ...      │ ...      │ ...        │ ...      │ ...                          │
  └─────────────────────────┴──────────┴──────────┴────────────┴──────────┴──────────────────────────────┘
```

With `--detailed`, additional sections appear after the table:

```
  How Scoring Works
  ────────────────────────────────────────
  Each stargazer is scored on five factors (current weights from config):

  Factor     Weight  What it measures              Max score at
  Age        15%     Account age in days           ≥ 365 days
  Activity   35%     Commits + PRs + issues + reviews  ≥ 100 contributions
  Repos      15%     Count + originality + stars   ≥ 10 repos, low fork%
  Social     20%     Graph size + follower ratio   ≥ 20, ratio ≥ 1.0
  Profile    15%     Bio and location filled in    Both present

  The final score is the weighted sum scaled to 0-100.
  Flags (new_account, no_repos, empty_profile, no_contributions,
  suspicious_ratio) are informational only.

  Interpretation
  ────────────────────────────────────────
  With a mean trust score of 72.3 and 3.7% of sampled stargazers
  scoring below 30, this repository's stars appear highly organic. The
  distribution is right-skewed with 74.0% of users scoring above 60,
  indicating a predominantly genuine audience.
```

## Project Structure

```
src/
  index.ts       CLI entry point (commander)
  github.ts      GitHub GraphQL client with retry/rate-limit handling
  sampling.ts    Deterministic page-based sampling
  features.ts    Feature extraction and normalization
  scoring.ts     Weighted trust score computation
  output.ts      Terminal report rendering
  types.ts       TypeScript interfaces and Zod schemas
config/
  default-weights.json   Scoring weight configuration
```

## Development

```bash
# Type-check
pnpm run typecheck
```

## License

MIT
