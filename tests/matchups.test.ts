import assert from "node:assert/strict";
import test from "node:test";
import { DATA_META, HEROES } from "../app/data.ts";
import {
  COUNTERS_BY_ENEMY,
  MATCHUP_META,
  SYNERGY_BY_ALLY,
  getMatchupEdge,
  getSynergyEdge,
} from "../app/matchups.ts";

const MAX_EDGE_PP = 15;

test("ships only Mythic data and preserves gaps after removing stale records", () => {
  const heroNames = new Set(HEROES.map((hero) => hero.name));
  const enemyNames = Object.keys(COUNTERS_BY_ENEMY);
  const edgeCount = Object.values(COUNTERS_BY_ENEMY)
    .reduce((sum, counters) => sum + Object.keys(counters).length, 0);

  assert.deepEqual([...MATCHUP_META.rankTiers], ["mythic"]);
  assert.equal(DATA_META.rankId, 4);
  assert.equal(DATA_META.timeframeId, 3);
  assert.equal(DATA_META.snapshot, DATA_META.sourceUpdatedAt.slice(0, 10));
  assert.equal(MATCHUP_META.counterTimeWindow, "7d");
  const checkedAt = Date.parse(MATCHUP_META.freshnessCheckedAt);
  assert.ok(checkedAt - Date.parse(MATCHUP_META.counterSourceOldest) <= 7 * 86_400_000);
  assert.ok(Date.parse(MATCHUP_META.counterSourceNewest) <= checkedAt);
  assert.equal(MATCHUP_META.synergyTimeWindow, null);
  assert.equal(MATCHUP_META.synergySourceUpdatedAt, null);
  assert.equal(MATCHUP_META.heroCount, HEROES.length);
  assert.equal(enemyNames.length, HEROES.length);
  assert.deepEqual(new Set(enemyNames), heroNames);
  assert.ok(edgeCount > 0, "must have some verified fresh matchup records");

  for (const [enemy, counters] of Object.entries(COUNTERS_BY_ENEMY)) {
    for (const [candidate, edge] of Object.entries(counters)) {
      assert.ok(heroNames.has(candidate), `${candidate} is not in the local hero roster`);
      assert.ok(edge > 0, `${candidate} vs ${enemy} must be a positive directional edge`);
      assert.ok(edge <= MAX_EDGE_PP, `${candidate} vs ${enemy} exceeds the ${MAX_EDGE_PP}pp ceiling`);
    }
  }
});

test("keeps the selected enemy's counter direction explicit", () => {
  const [enemy, counters] = Object.entries(COUNTERS_BY_ENEMY).find(
    ([name, edges]) => Object.keys(edges).some((candidate) => !COUNTERS_BY_ENEMY[candidate]?.[name]),
  )!;
  const [candidate, edge] = Object.entries(counters).find(
    ([name]) => !COUNTERS_BY_ENEMY[name]?.[enemy],
  )!;

  assert.equal(getMatchupEdge(candidate, enemy), edge);
  assert.equal(getMatchupEdge(enemy, candidate), -edge);
});

test("ships a symmetric synergy table alongside the counters", () => {
  const heroNames = new Set(HEROES.map((hero) => hero.name));
  const partnerCounts = HEROES.map((hero) => Object.keys(SYNERGY_BY_ALLY[hero.name] ?? {}).length);

  assert.deepEqual(new Set(Object.keys(SYNERGY_BY_ALLY)), heroNames);
  assert.ok(Math.min(...partnerCounts) > 0, "every hero needs at least one measured partner");

  for (const [hero, partners] of Object.entries(SYNERGY_BY_ALLY)) {
    for (const [partner, edge] of Object.entries(partners)) {
      assert.ok(heroNames.has(partner), `${partner} is not in the local hero roster`);
      assert.notEqual(partner, hero, `${hero} cannot be its own partner`);
      assert.ok(edge > 0, `${hero} + ${partner} must be a positive synergy edge`);
      assert.ok(edge <= MAX_EDGE_PP, `${hero} + ${partner} exceeds the ${MAX_EDGE_PP}pp ceiling`);
      assert.equal(SYNERGY_BY_ALLY[partner]?.[hero], edge, `${hero} + ${partner} is not symmetric`);
      assert.equal(getSynergyEdge(hero, partner), edge);
    }
  }
});

test("reports zero for synergy pairs the source never measured", () => {
  const [hero] = HEROES;
  const partners = new Set(Object.keys(SYNERGY_BY_ALLY[hero.name]));
  const stranger = HEROES.find((other) => other.name !== hero.name && !partners.has(other.name))!;

  assert.equal(getSynergyEdge(stranger.name, hero.name), 0);
});

// Fresh-only coverage leaves per-hero gaps (a given enemy may have no fresh counter in
// some lane), so check that every lane filter can still surface measured counters overall.
test("every lane has measured counters for most enemies", () => {
  const lanes = ["Exp Lane", "Gold Lane", "Mid Lane", "Jungle", "Roam"];

  for (const lane of lanes) {
    const covered = Object.values(COUNTERS_BY_ENEMY).filter((counters) =>
      HEROES.some((hero) => hero.lane.includes(lane) && counters[hero.name] > 0),
    ).length;
    assert.ok(covered > HEROES.length / 2, `only ${covered} enemies have a measured ${lane} counter`);
  }
});
