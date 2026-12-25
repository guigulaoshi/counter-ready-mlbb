import assert from "node:assert/strict";
import test from "node:test";
import { DATA_META, HEROES } from "../app/data.ts";
import {
  COUNTERS_BY_ENEMY,
  MATCHUP_META,
  getMatchupEdge,
} from "../app/matchups.ts";

const MAX_EDGE_PP = 15;

test("ships fused Mythic counter data from mlbb.tools and official GMS", () => {
  const heroNames = new Set(HEROES.map((hero) => hero.name));
  const enemyNames = Object.keys(COUNTERS_BY_ENEMY);
  const edgeCount = Object.values(COUNTERS_BY_ENEMY)
    .reduce((sum, counters) => sum + Object.keys(counters).length, 0);

  assert.deepEqual([...MATCHUP_META.rankTiers], ["mythic"]);
  assert.deepEqual([...MATCHUP_META.sources], ["mlbb.tools", "moonton-gms"]);
  assert.equal(DATA_META.rankId, 4);
  assert.equal(DATA_META.timeframeId, 3);
  assert.equal(DATA_META.snapshot, DATA_META.sourceUpdatedAt.slice(0, 10));
  assert.equal(MATCHUP_META.counterTimeWindow, "7d");
  const checkedAt = Date.parse(MATCHUP_META.freshnessCheckedAt);
  assert.ok(checkedAt - Date.parse(MATCHUP_META.counterSourceOldest) <= 7 * 86_400_000);
  assert.ok(Date.parse(MATCHUP_META.counterSourceNewest) <= checkedAt);
  assert.ok(MATCHUP_META.gmsCounterEdges > 500, "must fuse official GMS counter records");
  assert.equal(MATCHUP_META.heroCount, HEROES.length);
  assert.equal(enemyNames.length, HEROES.length);
  assert.deepEqual(new Set(enemyNames), heroNames);
  assert.ok(edgeCount > 1500, "fused graph must have broad Mythic matchup coverage");

  for (const [enemy, counters] of Object.entries(COUNTERS_BY_ENEMY)) {
    for (const [candidate, edge] of Object.entries(counters)) {
      assert.ok(heroNames.has(candidate), `${candidate} is not in the local hero roster`);
      assert.ok(edge > 0, `${candidate} vs ${enemy} must be a positive directional edge`);
      assert.ok(edge <= MAX_EDGE_PP, `${candidate} vs ${enemy} exceeds the ${MAX_EDGE_PP}pp ceiling`);
    }
  }
});

test("returns antisymmetric signed net edges", () => {
  const [enemy, counters] = Object.entries(COUNTERS_BY_ENEMY).find(
    ([name, edges]) => Object.keys(edges).some((candidate) => !COUNTERS_BY_ENEMY[candidate]?.[name]),
  )!;
  const [candidate, edge] = Object.entries(counters).find(
    ([name]) => !COUNTERS_BY_ENEMY[name]?.[enemy],
  )!;

  assert.equal(getMatchupEdge(candidate, enemy), edge);
  assert.equal(getMatchupEdge(enemy, candidate), -edge);

  for (const [e, map] of Object.entries(COUNTERS_BY_ENEMY)) {
    for (const c of Object.keys(map)) {
      assert.equal(getMatchupEdge(c, e), -getMatchupEdge(e, c));
    }
  }
});

test("every lane has measured counters for most enemies", () => {
  const lanes = ["Exp Lane", "Gold Lane", "Mid Lane", "Jungle", "Roam"];

  for (const lane of lanes) {
    const covered = Object.values(COUNTERS_BY_ENEMY).filter((counters) =>
      HEROES.some((hero) => hero.lane.includes(lane) && counters[hero.name] > 0),
    ).length;
    assert.ok(covered > HEROES.length * 0.7, `only ${covered} enemies have a measured ${lane} counter`);
  }
});
