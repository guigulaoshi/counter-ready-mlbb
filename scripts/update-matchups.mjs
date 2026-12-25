import { readFile, writeFile } from "node:fs/promises";
import { STATS_URL, parseHeroStatistics } from "./hero-statistics.mjs";
import { isFreshCounter } from "./counter-records.mjs";

const API_BASE = "https://mlbb.tools/api/counter";
const OFFICIAL_COUNTER_API = "https://api.gms.moontontech.com/api/gms/source/2669606/2756569";
const RANK_TIERS = ["mythic"];
const fetchedAt = new Date().toISOString();
const fetchTime = Date.parse(fetchedAt);
let excludedCounterRows = 0;
const counterSourceDates = [];
// Rare heroes get thin pair samples, so a handful of edges land far outside the
// distribution. Shrink ultra-low-appearance GMS edges and clip at 15pp so one
// noisy pair cannot dominate a recommendation.
const MAX_EDGE_PP = 15;
const GMS_APPEARANCE_PRIOR = 0.0015;
const CONCURRENCY = 4;
const MAX_ATTEMPTS = 6;
const RETRY_DELAY_MS = 750;

const dataUrl = new URL("../app/data.ts", import.meta.url);
const dataSource = await readFile(dataUrl, "utf8");
const heroBlock = dataSource.split("export const HEROES: Hero[] = ")[1];

if (!heroBlock) {
  throw new Error("Could not find HEROES in app/data.ts");
}

const heroes = JSON.parse(heroBlock.slice(0, heroBlock.lastIndexOf("]") + 1));
const heroNames = heroes.map((hero) => hero.name);
const heroNameSet = new Set(heroNames);
const heroIdToName = new Map(heroes.map((hero) => [hero.id, hero.name]));

if (heroNames.length < 100 || heroNameSet.size !== heroNames.length) {
  throw new Error(`Unexpected hero roster: ${heroNames.length} rows, ${heroNameSet.size} unique names`);
}

/**
 * Roles, lanes, specialties and portraits come from the official Moonton hero list, which
 * is updated with each patch (lane tags get reshuffled when heroes are reworked or rebalanced).
 */
const OFFICIAL_HERO_API = "https://api.gms.moontontech.com/api/gms/source/2669606/2756564";
const OFFICIAL_LANES = { Jungling: "Jungle", Roaming: "Roam" };

async function syncOfficialMetadata() {
  const records = await withRetry("official hero list", async () => {
    const response = await fetch(OFFICIAL_HERO_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-lang": "en" },
      body: JSON.stringify({
        pageSize: 200,
        pageIndex: 1,
        filters: [],
        sorts: [{ data: { field: "hero_id", order: "desc" }, type: "sequence" }],
        object: [],
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload.data?.records)) throw new Error("Missing hero records");
    return payload.data.records;
  });

  const official = new Map(records.map((record) => [record.data.hero.data.heroid, record.data.hero.data]));
  const missing = heroes.filter((hero) => !official.has(hero.id)).map((hero) => hero.name);
  if (missing.length > 0) throw new Error(`Official hero list is missing: ${missing.join(", ")}`);
  const unknown = [...official.values()].filter((row) => !heroes.some((hero) => hero.id === row.heroid));
  if (unknown.length > 0) {
    console.warn(`Official list has heroes not in app/data.ts: ${unknown.map((row) => row.name).join(", ")}`);
  }

  const changes = [];
  for (const hero of heroes) {
    const row = official.get(hero.id);
    if (row.name !== hero.name) throw new Error(`Hero ${hero.id} is ${row.name} officially, ${hero.name} locally`);
    const next = {
      img: row.head,
      role: row.sortlabel.filter(Boolean),
      lane: row.roadsortlabel.filter(Boolean).map((lane) => OFFICIAL_LANES[lane] ?? lane),
      spec: row.speciality.filter(Boolean),
    };
    for (const [key, value] of Object.entries(next)) {
      if (JSON.stringify(value) === JSON.stringify(hero[key])) continue;
      if (key !== "img") changes.push(`${hero.name} ${key}: ${hero[key].join("/")} -> ${value.join("/")}`);
      hero[key] = value;
    }
  }
  return changes;
}

const metadataChanges = await syncOfficialMetadata();
for (const change of metadataChanges) console.log(change);

const heroStatistics = await withRetry("Mythic seven-day statistics", async () => {
  const response = await fetch(STATS_URL, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseHeroStatistics(await response.json(), heroes, Date.now(), { reportClockSkew: true });
});
if (heroStatistics.sourceDateStatus !== "verified") {
  console.warn(`Statistics source clock anomaly: ${heroStatistics.updatedAt}; importing scoped values with an explicit UI warning, not verified freshness.`);
}

function slugify(name) {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[.'’]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .replace(/^chang-e$/, "change");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(label, task) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw new Error(`${label}: ${error.message}`);
      await sleep(RETRY_DELAY_MS * attempt);
    }
  }
}

/** Counter edges come from the JSON API, which returns every significant pair for the tier. */
async function fetchCounters(heroName, slug, rankTier) {
  const url = `${API_BASE}?heroSlug=${encodeURIComponent(slug)}&rankTier=${rankTier}`;

  return withRetry(`${heroName} counters (${rankTier})`, async () => {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "counter-ready-mlbb-data-updater/2.0" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const payload = await response.json();
    if (payload.hero?.name !== heroName) {
      throw new Error(`Expected ${heroName}, received ${payload.hero?.name ?? "no hero"}`);
    }
    if (!Array.isArray(payload.counters)) throw new Error("Missing counters array");

    const counters = new Map();
    for (const row of payload.counters) {
      if (!isFreshCounter(row, fetchTime)) {
        excludedCounterRows += 1;
        continue;
      }
      const candidate = row.hero_a?.name;
      const edge = Number(row.increase_win_rate) * 100;
      if (!heroNameSet.has(candidate) || !Number.isFinite(edge) || edge <= 0) continue;
      counters.set(candidate, edge);
      counterSourceDates.push(row.updated_at);
    }
    return counters;
  });
}

/**
 * Official Moonton GMS Mythic counter endpoint (bigrank=9, match_type=0, camp_type=0).
 * Each record gives top-5 heroes the main hero beats (sub_hero, positive increase_win_rate)
 * and top-5 heroes that beat the main hero (sub_hero_last, negative increase_win_rate).
 * Shrink thin-sample pairs using hero_appearance_rate so rare matchups do not spike.
 */
async function fetchOfficialGmsCounters() {
  return withRetry("official GMS Mythic counters", async () => {
    const response = await fetch(OFFICIAL_COUNTER_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-lang": "en" },
      body: JSON.stringify({
        pageSize: 200,
        pageIndex: 1,
        filters: [
          { field: "bigrank", operator: "eq", value: "9" },
          { field: "match_type", operator: "eq", value: "0" },
          { field: "camp_type", operator: "eq", value: "0" },
        ],
        sorts: [],
        object: [],
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const records = payload.data?.records;
    if (!Array.isArray(records) || records.length < 100) {
      throw new Error(`Unexpected official GMS counter record count: ${records?.length ?? 0}`);
    }

    const edges = [];
    const shrink = (rawPp, appearanceRate) => {
      const rate = Number(appearanceRate);
      if (!Number.isFinite(rate) || rate <= 0) return rawPp * 0.5;
      return rawPp * (rate / (rate + GMS_APPEARANCE_PRIOR));
    };

    for (const record of records) {
      const data = record?.data;
      const mainName = heroIdToName.get(Number(data?.main_heroid));
      if (!mainName) continue;

      for (const item of data.sub_hero ?? []) {
        const enemyName = heroIdToName.get(Number(item?.heroid));
        const rawPp = Number(item?.increase_win_rate) * 100;
        if (!enemyName || enemyName === mainName || !Number.isFinite(rawPp) || rawPp <= 0) continue;
        edges.push({ enemy: enemyName, candidate: mainName, edge: shrink(rawPp, item.hero_appearance_rate) });
      }

      for (const item of data.sub_hero_last ?? []) {
        const candidateName = heroIdToName.get(Number(item?.heroid));
        const rawPp = Math.abs(Number(item?.increase_win_rate)) * 100;
        if (!candidateName || candidateName === mainName || !Number.isFinite(rawPp) || rawPp <= 0) continue;
        edges.push({ enemy: mainName, candidate: candidateName, edge: shrink(rawPp, item.hero_appearance_rate) });
      }
    }
    return edges;
  });
}

const counterSamples = new Map();

function pushSample(store, key, value) {
  const bucket = store.get(key);
  if (bucket) bucket.push(value);
  else store.set(key, [value]);
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

const jobs = heroNames.flatMap((name) => RANK_TIERS.map((rankTier) => ({ name, rankTier })));
let cursor = 0;
let done = 0;

async function worker() {
  while (cursor < jobs.length) {
    const { name, rankTier } = jobs[cursor];
    cursor += 1;
    const slug = slugify(name);

    const counters = await fetchCounters(name, slug, rankTier);
    for (const [candidate, edge] of counters) {
      pushSample(counterSamples, `${name}\t${candidate}`, edge);
    }

    done += 1;
    process.stdout.write(`\rFetched ${done}/${jobs.length} hero-tier pairs`);
  }
}

const [gmsEdges] = await Promise.all([
  fetchOfficialGmsCounters(),
  ...Array.from({ length: CONCURRENCY }, () => worker()),
]);
process.stdout.write("\n");

let gmsAddedEdges = 0;
for (const { enemy, candidate, edge } of gmsEdges) {
  const key = `${enemy}\t${candidate}`;
  if (!counterSamples.has(key)) gmsAddedEdges += 1;
  pushSample(counterSamples, key, edge);
}

const round = (value) => Number(value.toFixed(3));

const countersByEnemy = {};
for (const name of heroNames) {
  countersByEnemy[name] = {};
}

let clipped = 0;
const clip = (value) => {
  if (value <= MAX_EDGE_PP) return value;
  clipped += 1;
  return MAX_EDGE_PP;
};

for (const [key, samples] of counterSamples) {
  const [enemy, candidate] = key.split("\t");
  countersByEnemy[enemy][candidate] = clip(round(mean(samples)));
}

const sortDesc = (table) =>
  Object.fromEntries(
    Object.entries(table).map(([name, edges]) => [
      name,
      Object.fromEntries(Object.entries(edges).sort(([, a], [, b]) => b - a)),
    ]),
  );

const sortedCounters = sortDesc(countersByEnemy);

const emptyCounters = heroNames.filter((name) => Object.keys(sortedCounters[name]).length === 0);
if (emptyCounters.length > 0) {
  console.warn(`No fresh counter edges for: ${emptyCounters.join(", ")}; leaving these empty.`);
}
if (counterSourceDates.length === 0) throw new Error("No fresh Mythic seven-day counter records returned");

if (clipped > 0) {
  console.warn(`Clipped ${clipped} edges to the ${MAX_EDGE_PP}pp ceiling.`);
}

const generatedAt = new Date().toISOString();
const snapshot = heroStatistics.updatedAt.slice(0, 10);
counterSourceDates.sort();
const tierList = RANK_TIERS.map((tier) => `"${tier}"`).join(", ");
const serialize = (table) =>
  Object.entries(table)
    .map(([name, edges]) => `  ${JSON.stringify(name)}: ${JSON.stringify(edges)},`)
    .join("\n");

const output = `/**
 * Generated Mythic solo-queue counter snapshot.
 * Sources: ${API_BASE}?heroSlug=<slug>&rankTier=<tier> (7d verified)
 *          ${OFFICIAL_COUNTER_API} (Official Moonton GMS Mythic counters, appearance-shrunk)
 * Rank: Mythic only. mlbb.tools counters must have time_window=7d and an update within 7 days.
 * Generated: ${generatedAt}
 *
 * COUNTERS_BY_ENEMY: outer key = enemy hero; nested key = candidate that beats them.
 * Values are win-rate advantage in percentage points, fused across sources when both report
 * a pair, and clipped at ${MAX_EDGE_PP}pp so a thin sample cannot dominate.
 * A missing pair means "not reported", which the app treats as 0.
 * Run 'npm run data:update-matchups' to refresh after a patch.
 */
export const MATCHUP_META = {
  rankTiers: [${tierList}] as const,
  sources: ["mlbb.tools", "moonton-gms"] as const,
  generatedAt: "${generatedAt}",
  freshnessCheckedAt: "${fetchedAt}",
  counterTimeWindow: "7d",
  counterSourceOldest: "${counterSourceDates[0]}",
  counterSourceNewest: "${counterSourceDates.at(-1)}",
  excludedCounterRows: ${excludedCounterRows},
  gmsCounterEdges: ${gmsEdges.length},
  gmsAddedEdges: ${gmsAddedEdges},
  heroCount: ${heroNames.length},
} as const;

export const COUNTERS_BY_ENEMY: Record<string, Record<string, number>> = {
${serialize(sortedCounters)}
};
`;

await writeFile(new URL("../app/matchups.generated.ts", import.meta.url), output);

let statUpdates = 0;
for (const hero of heroes) {
  const stats = heroStatistics.stats.get(hero.name);
  for (const key of ["wr", "pr", "br"]) {
    const value = stats[key];
    if (value !== hero[key]) {
      hero[key] = value;
      statUpdates += 1;
    }
  }
}

const nextData = dataSource
  .replace(/snapshot: "[^"]*"/, `snapshot: "${snapshot}"`)
  .replace(/sourceUpdatedAt: "[^"]*"/, `sourceUpdatedAt: "${heroStatistics.updatedAt}"`)
  .replace(/fetchedAt: "[^"]*"/, `fetchedAt: "${generatedAt}"`)
  .replace(/ {2}sourceDateStatus: "[^"]*",\n/, "")
  .replace(/ {2}sourceUpdatedAt:/, `  sourceDateStatus: "${heroStatistics.sourceDateStatus}",\n  sourceUpdatedAt:`)
  .replace(
    /export const HEROES: Hero\[\] = [\s\S]*;\n$/,
    `export const HEROES: Hero[] = ${JSON.stringify(heroes, null, 2)};\n`,
  );
await writeFile(dataUrl, nextData);
console.log(`Excluded ${excludedCounterRows} stale, undated or wrong-scope counter records.`);

const counterEdges = Object.values(sortedCounters).reduce((sum, edges) => sum + Object.keys(edges).length, 0);
console.log(
  `Wrote ${heroNames.length} heroes, ${counterEdges} fused counter edges ` +
    `(including ${gmsAddedEdges} new edges from official GMS), refreshed ${statUpdates} hero stat values and ` +
    `${metadataChanges.length} official role/lane/specialty tags for ${snapshot}.`,
);
