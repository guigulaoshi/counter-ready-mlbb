import type { Hero } from "./data.ts";
import { getMatchupEdge } from "./matchups.ts";

export type ScoreMode = "predicted" | "delta";

export type Recommendation = Hero & {
  /** Predicted match win rate (%) via Bayesian log-odds composition (zero magic numbers). */
  predictedWr: number;
  /** Net win-rate shift (percentage points) contributed by matchups against the enemy lineup. */
  matchupDelta: number;
  /** Primary ranking score: predictedWr in "predicted" mode, matchupDelta in "delta" mode. */
  score: number;
  coverage: number;
  threats: number;
  laneThreat: boolean;
};

const LANING_LANES = new Set(["Exp Lane", "Gold Lane", "Mid Lane"]);

function clampProb(p: number): number {
  return Math.min(0.95, Math.max(0.05, p));
}

export function logit(p: number): number {
  const c = clampProb(p);
  return Math.log(c / (1 - c));
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/**
 * Bayesian log-odds matchup composition (zero magic numbers):
 *   z_0     = logit(wr_h)
 *   delta_e = logit(wr_h + edge(h, e)) - logit(wr_h)
 *   P(win)  = sigmoid(z_0 + sum_e delta_e)
 *
 * Against 1 enemy this equals wr_h + edge(h, e) exactly.
 * Against multiple enemies, independent matchup log-odds shifts add naturally
 * without arbitrary breadth/meta/lane constants, and stay bounded in (0%, 100%).
 */
function scoreCandidates(
  heroes: Hero[],
  enemies: Hero[],
  lane: string,
  mode: ScoreMode = "predicted",
  counterEdge = getMatchupEdge,
): Recommendation[] {
  if (!enemies.length) return [];
  const picked = new Set(enemies.map((hero) => hero.name));
  const isLaningRole = LANING_LANES.has(lane);

  return heroes
    .filter((hero) => !picked.has(hero.name) && hero.lane.includes(lane))
    .map((hero) => {
      const baseProb = clampProb(hero.wr / 100);
      const baseLogit = logit(baseProb);
      let logOddsShift = 0;
      let coverage = 0;
      let threats = 0;
      let laneThreat = false;

      for (const enemy of enemies) {
        const edgePp = counterEdge(hero.name, enemy.name);
        if (edgePp === 0) continue;
        const condProb = clampProb(baseProb + edgePp / 100);
        logOddsShift += logit(condProb) - baseLogit;
        if (edgePp > 0) coverage += 1;
        if (edgePp < 0) {
          threats += 1;
          if (isLaningRole && enemy.lane.includes(lane)) laneThreat = true;
        }
      }

      const predictedWr = sigmoid(baseLogit + logOddsShift) * 100;
      const matchupDelta = predictedWr - hero.wr;
      const score = mode === "predicted" ? predictedWr : matchupDelta;

      return {
        ...hero,
        predictedWr,
        matchupDelta,
        score,
        coverage,
        threats,
        laneThreat,
      };
    })
    .filter((hero) => Number.isFinite(hero.score));
}

/**
 * Rank solo-queue picks. Always requires positive measured matchup lift (matchupDelta > 0)
 * so high base win rate alone never fabricates a recommendation.
 */
export function rankRecommendations(
  heroes: Hero[],
  enemies: Hero[],
  lane: string,
  mode: ScoreMode = "predicted",
  counterEdge = getMatchupEdge,
): Recommendation[] {
  return scoreCandidates(heroes, enemies, lane, mode, counterEdge)
    .filter((hero) => hero.coverage > 0 && hero.matchupDelta > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.matchupDelta - a.matchupDelta ||
        b.coverage - a.coverage ||
        b.pr - a.pr ||
        a.name.localeCompare(b.name),
    );
}

/** Most disadvantaged first; unknown pairs and neutral matchups are never warnings. */
export function rankAvoids(
  heroes: Hero[],
  enemies: Hero[],
  lane: string,
  mode: ScoreMode = "predicted",
  counterEdge = getMatchupEdge,
): Recommendation[] {
  return scoreCandidates(heroes, enemies, lane, mode, counterEdge)
    .filter((hero) => hero.threats > 0 && hero.matchupDelta < 0)
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.matchupDelta - b.matchupDelta ||
        Number(b.laneThreat) - Number(a.laneThreat) ||
        a.name.localeCompare(b.name),
    );
}
