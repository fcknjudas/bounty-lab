// Bounty scanner: finds fresh, low-competition, Python-friendly paid issues.
// Usage: node scan.mjs [--json]
// Env: GITHUB_TOKEN (optional, raises rate limits), DAYS (default 14)
import fs from "node:fs";
import path from "node:path";

const TOKEN = process.env.GITHUB_TOKEN || "";
const H = {
  Accept: "application/vnd.github+json",
  "User-Agent": "bounty-hunter",
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {})
};

const days = Number(process.env.DAYS || 14);
const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
const asJson = process.argv.includes("--json");

async function gh(url) {
  const r = await fetch(url, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

function rewardOf(text) {
  let max = 0;
  for (const m of text.matchAll(/\$\s?([\d][\d,]*(?:\.\d+)?)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  for (const m of text.matchAll(/([\d][\d,]*)\s?(?:USD|USDC|USDT)/gi)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return max;
}

const NOISE = /answer the \d+ linked question|credits?\b|suggestion #\d+|invite:|reciprocal|follow back/i;
const MIRROR = /bounty-plaza|not reviewed on this mirror|automated ci conformance mirror/i;

const queries = [
  `label:bounty state:open is:issue created:>${since} comments:<6`,
  `"bounty" in:title state:open is:issue created:>${since} comments:<6`
];

const found = new Map();
for (const q of queries) {
  const url = `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&sort=created&order=desc&per_page=50`;
  try {
    const j = await gh(url);
    for (const i of j.items || []) {
      const repo = i.repository_url.split("/repos/")[1];
      if (!found.has(i.html_url)) {
        found.set(i.html_url, {
          title: i.title,
          repo,
          url: i.html_url,
          comments: i.comments,
          created: i.created_at.slice(0, 10),
          labels: i.labels.map((l) => l.name),
          reward: rewardOf(`${i.title}\n${i.body || ""}`)
        });
      }
    }
  } catch (e) {
    console.error(`query failed: ${e.message}`);
  }
}

const issues = [...found.values()].filter(
  (i) => !NOISE.test(i.title) && !MIRROR.test(`${i.repo} ${i.title}`)
);

// repo metadata (language, stars) with a small on-disk cache
const CACHE_DIR = path.join(process.cwd(), ".cache");
const CACHE_FILE = path.join(CACHE_DIR, "repos.json");
let cache = {};
try {
  cache = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
} catch {
  cache = {};
}

const repos = [...new Set(issues.map((i) => i.repo))].slice(0, 40);
const meta = {};
const missing = repos.filter((r) => {
  if (cache[r]) {
    meta[r] = cache[r];
    return false;
  }
  return true;
});

for (let k = 0; k < missing.length; k += 10) {
  await Promise.all(
    missing.slice(k, k + 10).map(async (repo) => {
      try {
        const r = await gh(`https://api.github.com/repos/${repo}`);
        meta[repo] = { lang: r.language, stars: r.stargazers_count, pushed: r.pushed_at };
        cache[repo] = meta[repo];
      } catch {
        meta[repo] = {};
      }
    })
  );
}

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2));

for (const i of issues) Object.assign(i, meta[i.repo] || {});

const now = Date.now();
const scored = issues
  .filter((i) => {
    const isPython =
      i.lang === "Python" || /python|pytest|django|fastapi|flask/i.test(`${i.title}`);
    // unknown language (rate-limited metadata) is allowed only when funded
    const langOk = isPython || !i.lang;
    const serious = i.reward >= 20 || (i.stars || 0) >= 100;
    return langOk && serious;
  })
  .map((i) => {
    const ageDays = Math.round((now - Date.parse(i.created)) / 864e5);
    const score =
      Math.min(i.reward, 1000) / 10 +
      Math.min(i.stars || 0, 2000) / 100 +
      (i.comments <= 1 ? 15 : i.comments <= 3 ? 8 : 3) +
      Math.max(0, 10 - ageDays);
    return { ...i, ageDays, score: Math.round(score) };
  })
  .sort((a, b) => b.score - a.score);

// one entry per repo; low-trust repos otherwise flood the digest
const repoCount = new Map();
for (const i of scored) repoCount.set(i.repo, (repoCount.get(i.repo) || 0) + 1);
const seenRepos = new Set();
const deduped = scored.filter((i) => {
  if (seenRepos.has(i.repo)) return false;
  seenRepos.add(i.repo);
  i.moreFromRepo = repoCount.get(i.repo) - 1;
  return true;
});

if (asJson) {
  console.log(JSON.stringify(deduped, null, 2));
} else {
  const stamp = new Date().toISOString().slice(0, 10);
  const lines = [];
  lines.push(`# Bounty digest - ${stamp}`);
  lines.push(`Window: last ${days} days. Python-friendly, funded or popular.`);
  lines.push("");
  if (!deduped.length) lines.push("Nothing matched. Widen DAYS or lower filters.");
  for (const i of deduped) {
    lines.push(
      `## [${i.reward ? "$" + i.reward : "?"}] ${i.title}`.replace(/\n/g, " ")
    );
    lines.push(
      `- repo: \`${i.repo}\` (${i.lang || "?"}, ${i.stars ?? "?"} stars) | created ${i.created} (${i.ageDays}d ago) | ${i.comments} comments | score ${i.score}`
    );
    if (i.moreFromRepo) lines.push(`- (+${i.moreFromRepo} more open from this repo)`);
    lines.push(`- ${i.url}`);
    lines.push("");
  }
  const out = lines.join("\n");
  console.log(out);
  const dir = path.join(process.cwd(), "digests");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${stamp}.md`), out);
  console.error(`\nSaved: ${path.join(dir, `${stamp}.md`)} (${deduped.length} repos)`);
}
