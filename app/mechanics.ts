import type { Hero } from "./data.ts";
import type { Locale } from "./i18n.ts";

export type MechanicTip = {
  id: string;
  matchedEnemies: string[];
  label: string;
  counters: string[];
};

type MechanicRule = {
  id: string;
  enemies: string[];
  counters: string[];
  zh: string;
  en: string;
};

/**
 * Well-established kit-level hard counters that can be missing from 7-day
 * statistics when a counter hero has very low pick rate (e.g. Baxia at 0.07% PR).
 * Displayed as supplemental tips without distorting statistical win-rate math.
 */
const MECHANIC_RULES: MechanicRule[] = [
  {
    id: "heavy-heal",
    enemies: ["Estes", "Floryn", "Angela", "Rafaela", "Uranus", "Ruby", "Alice", "Yu Zhong", "Esmeralda"],
    counters: ["Baxia", "Luo Yi", "Atlas", "Tigreal"],
    zh: "高回血 / 连体抱团（优先出重伤）",
    en: "Heavy heal / deathball (buy anti-heal)",
  },
  {
    id: "dash-spam",
    enemies: ["Fanny", "Joy", "Wanwan", "Lancelot", "Ling", "Benedetta", "Harith", "Arlott", "Nolan", "Paquito"],
    counters: ["Phoveus", "Minsitthar", "Khufra", "Franco", "Kaja"],
    zh: "多段位移突进",
    en: "High-mobility / dash heavy",
  },
  {
    id: "projectiles",
    enemies: ["Chang'e", "Cyclops", "Kimmy", "Harley", "Granger", "Moskov", "Ixia", "Bane", "Beatrix"],
    counters: ["Lolita"],
    zh: "密集飞行道具 / 弹道输出",
    en: "Heavy projectile damage",
  },
  {
    id: "cc-engage",
    enemies: ["Atlas", "Tigreal", "Setter", "Guinevere", "Minotaur", "Kalea", "Gatotkaca", "Khufra"],
    counters: ["Diggie", "Akai", "Valir", "Wanwan"],
    zh: "强开团群控",
    en: "Hard AoE CC engage",
  },
  {
    id: "shield-stack",
    enemies: ["Esmeralda", "Mathilda", "Angela", "Lolita", "Freya", "Harith", "Hanabi", "Lapu-Lapu"],
    counters: ["Esmeralda", "Baxia", "Karrie"],
    zh: "厚护盾体系",
    en: "Heavy shield lineup",
  },
];

export function getMechanicTips(enemies: Hero[], locale: Locale): MechanicTip[] {
  if (!enemies.length) return [];
  const enemyNames = new Set(enemies.map((hero) => hero.name));
  const tips: MechanicTip[] = [];

  for (const rule of MECHANIC_RULES) {
    const matched = rule.enemies.filter((name) => enemyNames.has(name));
    if (!matched.length) continue;
    const counters = rule.counters.filter((name) => !enemyNames.has(name));
    if (!counters.length) continue;
    tips.push({
      id: rule.id,
      matchedEnemies: matched,
      label: locale === "zh" ? rule.zh : rule.en,
      counters,
    });
  }
  return tips;
}
