// Bounty scanner: GitHub + Superteam Earn + Gibwork.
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

async function getJson(url) {
  const r = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "bounty-hunter" }
  });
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
const JUNK = /ops digest|global tech briefing|new in-scope|bug bounty programme|bug bounty program|program\(s\) added|still works\?|dream cycle|security-adversarial/i;
const MAX_REWARD = 10000;

// ---------- GitHub ----------
const queries = [
  `label:bounty state:open is:issue created:>${since} comments:<6`,
  `"bounty" in:title state:open is:issue created:>${since} comments:<6`,
  `"/bounty" in:body state:open is:issue created:>${since} comments:<6`,
  `"/reward" in:body state:open is:issue created:>${since} comments:<6`
];

const found = new Map();
for (const q of queries) {
  const url = `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&sort=created&order=desc&per_page=50`;
  try {
    const j = await gh(url);
    for (const i of j.items || []) {
      const repo = i.repository_url.split("/repos/")[1];
      if (!found.has(i.html_url)) {
        const rawReward = rewardOf(`${i.title}\n${i.body || ""}`);
        found.set(i.html_url, {
          platform: "GitHub",
          title: i.title,
          repo,
          url: i.html_url,
          comments: i.comments,
          created: i.created_at.slice(0, 10),
          labels: i.labels.map((l) => l.name),
          reward: rawReward > MAX_REWARD ? 0 : rawReward,
          suspicious: rawReward > MAX_REWARD
        });
      }
    }
  } catch (e) {
    console.error(`query failed: ${e.message}`);
  }
}

const issues = [...found.values()].filter(
  (i) =>
    !NOISE.test(i.title) &&
    !MIRROR.test(`${i.repo} ${i.title}`) &&
    !JUNK.test(i.title) &&
    !(i.reward === 0 && /bug bounty/i.test(i.title))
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

// ---------- Superteam Earn ----------
const platform = [];
try {
  const st = await getJson("https://earn.superteam.fun/api/listings?status=open&limit=100");
  for (const x of st) {
    platform.push({
      platform: "Superteam",
      title: String(x.title || "").replace(/\s+/g, " "),
      repo: x.sponsor?.name || "Superteam",
      url: `https://earn.superteam.fun/listing/${x.slug}`,
      comments: 0,
      created: "",
      deadline: x.deadline ? x.deadline.slice(0, 10) : "",
      labels: [x.type, x.token, x.agentAccess].filter(Boolean),
      reward: Number(x.rewardAmount) || 0,
      token: x.token || "",
      lang: "",
      stars: 0
    });
  }
} catch (e) {
  console.error(`superteam failed: ${e.message}`);
}

// ---------- Gibwork ----------
try {
  const g = await getJson("https://gib.work/api/explore");
  for (const b of g.results || []) {
    platform.push({
      platform: "Gibwork",
      title: String(b.title || "").replace(/\s+/g, " "),
      repo: "Gibwork",
      url: `https://gib.work/bounties/${b.id}`,
      comments: 0,
      created: "",
      deadline: b.deadline ? b.deadline.slice(0, 10) : "",
      labels: b.tags || [],
      reward: 0,
      token: b.asset?.symbol || "",
      lang: "",
      stars: 0
    });
  }
} catch (e) {
  console.error(`gibwork failed: ${e.message}`);
}

// ---------- score ----------
const now = Date.now();

const scored = issues
  .filter((i) => {
    const bountyish =
      i.reward >= 20 ||
      /bounty/i.test(i.title) ||
      (i.labels || []).some((l) => /bounty/i.test(l));
    const trusted = (i.stars || 0) >= 3 || i.reward >= 100;
    return bountyish && trusted;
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

const platformScored = platform
  .filter((p) => (p.deadline ? Date.parse(p.deadline) > now - 864e5 : true))
  .map((p) => {
    const daysLeft = p.deadline
      ? Math.max(0, Math.round((Date.parse(p.deadline) - now) / 864e5))
      : 30;
    const score =
      Math.min(p.reward, 1000) / 10 +
      (p.reward ? 10 : 0) +
      Math.max(0, 14 - daysLeft) / 2 +
      5;
    return { ...p, daysLeft, score: Math.round(score) };
  })
  .sort((a, b) => b.score - a.score);

// one GitHub entry per repo; low-trust repos otherwise flood the digest
const repoCount = new Map();
for (const i of scored) repoCount.set(i.repo, (repoCount.get(i.repo) || 0) + 1);
const seenRepos = new Set();
const githubDeduped = scored.filter((i) => {
  if (seenRepos.has(i.repo)) return false;
  seenRepos.add(i.repo);
  i.moreFromRepo = repoCount.get(i.repo) - 1;
  return true;
});

const deduped = [...githubDeduped, ...platformScored].sort((a, b) => b.score - a.score);

if (asJson) {
  console.log(JSON.stringify(deduped, null, 2));
} else {
  const stamp = new Date().toISOString().slice(0, 10);
  const lines = [];
  lines.push(`# Bounty digest - ${stamp}`);
  lines.push(`Window: last ${days} days. GitHub + Superteam + Gibwork.`);
  lines.push("");
  if (!deduped.length) lines.push("Nothing matched. Widen DAYS or lower filters.");
  for (const i of deduped) {
    const money = i.reward ? "$" + i.reward : "?";
    lines.push(`## [${money}] ${i.title}`.replace(/\n/g, " "));
    if (i.platform === "GitHub") {
      lines.push(
        `- GitHub: \`${i.repo}\` (${i.lang || "?"}, ${i.stars ?? "?"} stars) | created ${i.created} (${i.ageDays}d ago) | ${i.comments} comments | score ${i.score}`
      );
    } else {
      lines.push(
        `- ${i.platform}: ${i.repo} | deadline ${i.deadline || "?"} (${i.daysLeft}d left) | ${i.token || "?"} | ${i.labels.join(", ")} | score ${i.score}`
      );
    }
    if (i.moreFromRepo) lines.push(`- (+${i.moreFromRepo} more open from this repo)`);
    lines.push(`- ${i.url}`);
    lines.push("");
  }
  const out = lines.join("\n");
  console.log(out);
  const dir = path.join(process.cwd(), "digests");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${stamp}.md`), out);
  console.error(`\nSaved: ${path.join(dir, `${stamp}.md`)} (${deduped.length} entries)`);
}
