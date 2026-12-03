# bounty-lab

Scanner for fresh, low-competition paid open-source issues.

## What it does

- Searches GitHub for open issues labelled `bounty` and for `bounty` in the title
- Filters noise: credit-only tasks, agent mirrors, invite spam
- Extracts the reward, scores by money / freshness / competition
- Writes a daily Markdown digest to `digests/`

## Usage

```sh
GITHUB_TOKEN=... node scan.mjs       # token raises rate limits 60 -> 5000/h
DAYS=30 node scan.mjs                # widen the window
node scan.mjs --json                 # machine-readable
```

Output goes to stdout and to `digests/YYYY-MM-DD.md`.

## Cron

```cron
0 9 * * * cd /path/to/bounty-lab && node scan.mjs >> digests/scan.log 2>&1
```

## Status

Early. Python-first; TypeScript support next. Reward extraction is heuristic —
always read the issue before starting.
