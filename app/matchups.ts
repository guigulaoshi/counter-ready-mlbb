export { COUNTERS_BY_ENEMY, MATCHUP_META } from "./matchups.generated.ts";

import { COUNTERS_BY_ENEMY } from "./matchups.generated.ts";

/**
 * Signed matchup edge in percentage points: positive means candidate counters enemy,
 * negative means enemy counters candidate. Taking the net difference handles rare
 * bidirectional entries cleanly.
 */
export function getMatchupEdge(candidate: string, enemy: string): number {
  const favorable = COUNTERS_BY_ENEMY[enemy]?.[candidate] ?? 0;
  const unfavorable = COUNTERS_BY_ENEMY[candidate]?.[enemy] ?? 0;
  if (!favorable && !unfavorable) return 0;
  return Number((favorable - unfavorable).toFixed(3));
}
