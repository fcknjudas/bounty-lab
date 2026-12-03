# bounty-lab

A scanner for fresh, low-competition paid open-source issues.

## Sources

- GitHub issues labelled `bounty`, plus `bounty` in the title or body
- Superteam Earn open listings
- Gibwork open tasks

## What it does

- Filters noise: credit-only tasks, agent mirrors, fake or absurd rewards, informational "bug bounty program" posts
- Extracts the reward and scores by money, freshness and competition
- Writes a daily Markdown digest to `digests/`

## Usage

```sh
GITHUB_TOKEN=... node scan.mjs       # token raises rate limits 60 -> 5000/h
DAYS=30 node scan.mjs                # widen the GitHub window
node scan.mjs --json                 # machine-readable
```

Output goes to stdout and to `digests/YYYY-MM-DD.md`.

## Cron

```cron
0 9 * * * cd /path/to/bounty-lab && set -a; . ~/.config/bounty-hunter/env; set +a; node scan.mjs >> digests/scan.log 2>&1
```

## Status

Early. GitHub + Superteam + Gibwork. Reward extraction is heuristic —
always read the issue before starting.
