import assert from "node:assert/strict";
import test from "node:test";
import { HEROES, type Hero } from "../app/data.ts";
import { getMatchupEdge } from "../app/matchups.ts";
import { getMechanicTips } from "../app/mechanics.ts";
import { rankAvoids, rankRecommendations } from "../app/recommendations.ts";

const hero = (name: string, wr = 50, lane = "Exp Lane", pr = 1): Hero => ({
  id: name.charCodeAt(0),
  name,
  wr,
  lane: [lane],
  img: "",
  role: [],
  spec: [],
  pr,
  br: 0,
});

const enemyExp = hero("EnemyExp", 50, "Exp Lane");
const enemyMid = hero("EnemyMid", 50, "Mid Lane");
const enemyGold = hero("EnemyGold", 50, "Gold Lane");

test("against a single enemy, predicted WR equals base WR + matchup edge exactly", () => {
  const candidate = hero("Alice", 52.3, "Exp Lane");
  const [res] = rankRecommendations([candidate], [enemyExp], "Exp Lane", "predicted", () => 5.4);
  assert.ok(Math.abs(res.predictedWr - 57.7) < 1e-9);
  assert.ok(Math.abs(res.matchupDelta - 5.4) < 1e-9);
});

test("hard-countering one enemy can beat mildly countering three enemies without magic numbers", () => {
  const hardCounter = hero("HardCounter", 50, "Exp Lane");
  const mildCounter = hero("MildCounter", 50, "Exp Lane");
  const edge = (candidate: string, opponent: string) => {
    if (candidate === "HardCounter") return opponent === "EnemyExp" ? 12 : 0;
    return 3.5;
  };
  const results = rankRecommendations(
    [hardCounter, mildCounter],
    [enemyExp, enemyMid, enemyGold],
    "Exp Lane",
    "predicted",
    edge,
  );
  assert.equal(results[0].name, "HardCounter");
  assert.ok(results[0].predictedWr > results[1].predictedWr);
});

test("predicted mode combines base WR naturally while never fabricating picks without counter evidence", () => {
  const weakMeta = hero("WeakMeta", 44, "Exp Lane");
  const strongMeta = hero("StrongMeta", 54, "Exp Lane");
  const noEvidence = hero("OpNoCounter", 58, "Exp Lane");
  const edge = (candidate: string) =>
    candidate === "WeakMeta" ? 4.0 : candidate === "StrongMeta" ? 3.0 : 0;

  const predicted = rankRecommendations([weakMeta, strongMeta, noEvidence], [enemyExp], "Exp Lane", "predicted", edge);
  assert.deepEqual(predicted.map((h) => h.name), ["StrongMeta", "WeakMeta"]);
  assert.ok(Math.abs(predicted[0].predictedWr - 57.0) < 1e-9);
  assert.ok(Math.abs(predicted[1].predictedWr - 48.0) < 1e-9);

  const delta = rankRecommendations([weakMeta, strongMeta, noEvidence], [enemyExp], "Exp Lane", "delta", edge);
  assert.deepEqual(delta.map((h) => h.name), ["WeakMeta", "StrongMeta"]);
});

test("excludes wrong lanes and picked enemies, with no fallback when empty", () => {
  const a = hero("A", 55, "Exp Lane");
  assert.deepEqual(rankRecommendations([a], [], "Exp Lane", "predicted", () => 5), []);
  assert.deepEqual(rankRecommendations([a], [enemyExp], "Exp Lane", "predicted", () => 0), []);
  assert.deepEqual(rankRecommendations([hero("MidOnly", 55, "Mid Lane")], [enemyExp], "Exp Lane", "predicted", () => 8), []);
});

test("avoid list flags same-lane threats and puts lowest predicted WR first", () => {
  const a = hero("A", 50, "Exp Lane");
  const b = hero("B", 46, "Exp Lane");
  const edges = (candidate: string, opponent: string) => {
    if (opponent === "EnemyExp" && candidate === "A") return -4;
    if (opponent === "EnemyMid" && candidate === "B") return -4;
    return 0;
  };
  const avoided = rankAvoids([a, b], [enemyExp, enemyMid], "Exp Lane", "predicted", edges);
  assert.equal(avoided.length, 2);
  assert.equal(avoided[0].name, "B");
  assert.equal(avoided.find((h) => h.name === "A")?.laneThreat, true);
  assert.equal(avoided.find((h) => h.name === "B")?.laneThreat, false);
});

test("mechanic tips surface Baxia and Luo Yi against Estes even if rare in 7d stats", () => {
  const estes = HEROES.find((h) => h.name === "Estes")!;
  const tips = getMechanicTips([estes], "zh");
  assert.ok(tips.length > 0);
  assert.ok(tips[0].counters.includes("Baxia"));
  assert.ok(tips[0].counters.includes("Luo Yi"));
});

test("real snapshot rankings produce valid bounded predicted win rates for X.Borg", () => {
  const selected = HEROES.find((h) => h.name === "X.Borg")!;
  const result = rankRecommendations(HEROES, [selected], "Exp Lane", "predicted");
  assert.ok(result.length > 0);
  for (const [index, candidate] of result.entries()) {
    assert.ok(candidate.predictedWr > candidate.wr);
    assert.ok(candidate.predictedWr < 100);
    assert.ok(Math.abs(candidate.matchupDelta - getMatchupEdge(candidate.name, selected.name)) < 1e-6);
    if (index) assert.ok(result[index - 1].predictedWr >= candidate.predictedWr);
  }
});
