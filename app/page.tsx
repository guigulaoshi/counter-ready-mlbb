"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DATA_META, HEROES, type Hero } from "./data";
import { COPY, LANE_FILTER_LABELS, ROLE_LABELS, type Locale } from "./i18n";
import { getMatchupEdge, MATCHUP_META } from "./matchups";
import { getMechanicTips } from "./mechanics";
import { rankAvoids, rankRecommendations, type ScoreMode } from "./recommendations";

const LANES = [
  { value: "Exp Lane", zh: "经验路", en: "EXP Lane", short: "EXP", icon: "⚔" },
  { value: "Gold Lane", zh: "金牌路", en: "Gold Lane", short: "GOLD", icon: "◉" },
  { value: "Mid Lane", zh: "中路", en: "Mid Lane", short: "MID", icon: "✦" },
  { value: "Jungle", zh: "打野", en: "Jungle", short: "JUNGLE", icon: "◆" },
  { value: "Roam", zh: "游走", en: "Roam", short: "ROAM", icon: "◇" },
] as const;

const LANING_LANES = new Set(["Exp Lane", "Gold Lane", "Mid Lane"]);
const MAX_ENEMIES = 5;
const POOL_STORAGE_KEY = "counter-ready-my-pool";
const MODE_STORAGE_KEY = "counter-ready-score-mode-v2";

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchupReasons(candidate: Hero, enemies: Hero[], lane: string, locale: Locale) {
  const t = COPY[locale];
  const isLaning = LANING_LANES.has(lane);
  const reasons: { magnitude: number; text: string }[] = [];
  for (const enemy of enemies) {
    const edge = getMatchupEdge(candidate.name, enemy.name);
    const sameLane = isLaning && enemy.lane.includes(lane);
    if (edge > 0) reasons.push({ magnitude: edge, text: t.edgeReason(enemy.name, edge, sameLane) });
    if (edge < 0) reasons.push({ magnitude: Math.abs(edge), text: t.threatReason(enemy.name, Math.abs(edge), sameLane) });
  }
  return reasons.sort((a, b) => b.magnitude - a.magnitude).map((item) => item.text);
}

function HeroPortrait({ hero, size = "normal" }: { hero: Hero; size?: "small" | "normal" | "large" }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`portrait portrait-${size}`}>
      {!failed ? (
        <img src={hero.img} alt={hero.name} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="portrait-fallback">{hero.name.slice(0, 2).toUpperCase()}</span>
      )}
    </span>
  );
}

export default function Home() {
  const [locale, setLocale] = useState<Locale>("zh");
  const [enemies, setEnemies] = useState<Hero[]>([]);
  const [lane, setLane] = useState<(typeof LANES)[number]["value"]>("Exp Lane");
  const [scoreMode, setScoreMode] = useState<ScoreMode>("predicted");
  const [myPool, setMyPool] = useState<string[]>([]);
  const [poolOnly, setPoolOnly] = useState(false);
  const [editingPool, setEditingPool] = useState(false);
  const [query, setQuery] = useState("");
  const [laneFilter, setLaneFilter] = useState("All");
  const [roleFilter, setRoleFilter] = useState("All");
  const [inspectedHero, setInspectedHero] = useState<string | null>(null);
  const rankingRef = useRef<HTMLDivElement>(null);
  const avoidRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const t = COPY[locale];
  const laneFilterLabels = LANE_FILTER_LABELS[locale];
  const roleFilterLabels = ROLE_LABELS[locale];
  const poolSet = useMemo(() => new Set(myPool), [myPool]);

  useEffect(() => {
    const savedLocale = localStorage.getItem("counter-ready-locale") as Locale | null;
    const browserLocale: Locale = navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
    const nextLocale = savedLocale === "zh" || savedLocale === "en" ? savedLocale : browserLocale;
    const savedMode = localStorage.getItem(MODE_STORAGE_KEY);
    const savedPoolRaw = localStorage.getItem(POOL_STORAGE_KEY);
    let parsedPool: string[] = [];
    if (savedPoolRaw) {
      try {
        const parsed = JSON.parse(savedPoolRaw);
        if (Array.isArray(parsed)) parsedPool = parsed.filter((item): item is string => typeof item === "string");
      } catch {
        parsedPool = [];
      }
    }
    const initTimer = window.setTimeout(() => {
      setLocale(nextLocale);
      if (savedMode === "predicted" || savedMode === "delta") setScoreMode(savedMode);
      if (parsedPool.length) setMyPool(parsedPool);
    }, 0);
    document.documentElement.lang = nextLocale === "zh" ? "zh-CN" : "en";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "/" && document.activeElement?.tagName !== "INPUT") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setQuery("");
        setEditingPool(false);
        searchRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const changeLocale = (nextLocale: Locale) => {
    setLocale(nextLocale);
    localStorage.setItem("counter-ready-locale", nextLocale);
    document.documentElement.lang = nextLocale === "zh" ? "zh-CN" : "en";
  };

  const changeScoreMode = (nextMode: ScoreMode) => {
    setScoreMode(nextMode);
    localStorage.setItem(MODE_STORAGE_KEY, nextMode);
  };

  const togglePoolHero = (heroName: string) => {
    setMyPool((current) => {
      const next = current.includes(heroName)
        ? current.filter((name) => name !== heroName)
        : [...current, heroName];
      localStorage.setItem(POOL_STORAGE_KEY, JSON.stringify(next));
      if (next.length === 0) setPoolOnly(false);
      return next;
    });
  };

  const selectEnemy = (hero: Hero) => {
    setEnemies((current) => {
      if (current.some((item) => item.name === hero.name)) {
        return current.filter((item) => item.name !== hero.name);
      }
      return current.length >= MAX_ENEMIES ? [...current.slice(1), hero] : [...current, hero];
    });
    setQuery("");
  };

  const onGridHeroClick = (hero: Hero) => {
    if (editingPool) {
      togglePoolHero(hero.name);
      return;
    }
    selectEnemy(hero);
  };

  const heroList = useMemo(() => {
    const cleanQuery = normalize(query);
    return HEROES.filter((hero) => laneFilter === "All" || hero.lane.includes(laneFilter))
      .filter((hero) => roleFilter === "All" || hero.role.includes(roleFilter))
      .filter((hero) =>
        !cleanQuery ||
        normalize(hero.name).includes(cleanQuery) ||
        hero.name.split(/\s|-/).map((part) => part[0]).join("").toLowerCase().includes(cleanQuery),
      )
      .sort((a, b) => b.pr - a.pr || b.wr - a.wr || a.name.localeCompare(b.name));
  }, [query, laneFilter, roleFilter]);

  const allRankedHeroes = useMemo(
    () => rankRecommendations(HEROES, enemies, lane, scoreMode),
    [enemies, lane, scoreMode],
  );
  const rankedHeroes = useMemo(
    () => (poolOnly && poolSet.size > 0 ? allRankedHeroes.filter((hero) => poolSet.has(hero.name)) : allRankedHeroes),
    [allRankedHeroes, poolOnly, poolSet],
  );
  const avoidedHeroes = useMemo(
    () => rankAvoids(HEROES, enemies, lane, scoreMode),
    [enemies, lane, scoreMode],
  );
  const mechanicTips = useMemo(() => getMechanicTips(enemies, locale), [enemies, locale]);
  const inspected = [...allRankedHeroes, ...avoidedHeroes].find((hero) => hero.name === inspectedHero);
  const reasons = inspected ? matchupReasons(inspected, enemies, lane, locale) : [];

  useEffect(() => {
    rankingRef.current?.scrollTo({ left: 0 });
    avoidRef.current?.scrollTo({ left: 0 });
  }, [enemies, lane, scoreMode, poolOnly]);

  const changeLane = (nextLane: (typeof LANES)[number]["value"]) => {
    setLane(nextLane);
    setInspectedHero(null);
    rankingRef.current?.scrollTo({ left: 0 });
  };

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#top" aria-label={t.homeLabel}>
          <img className="brand-mark" src="./favicon-bp-large.png" alt="" />
          <span>
            <h1>Mobile Legends</h1>
            <small>BANG BANG · {t.brandSubtitle}</small>
          </span>
        </a>
        <div className="top-actions">
          <button className="reset-button" type="button" disabled={!enemies.length} onClick={() => setEnemies([])}>{t.reset}</button>
          <div className="meta-strip">
            <span className="live-dot" aria-hidden="true" />
            <span>{DATA_META.season}</span>
            <b>PATCH {DATA_META.patch}</b>
            <b className="rank-meta">{DATA_META.rank}</b>
            <span>{t.statsWindow}</span>
            <span className="meta-date" title={DATA_META.fetchedAt}>{t.dataFetched} {DATA_META.fetchedAt.slice(0, 10)}</span>
          </div>
          <div className="language-switch" aria-label="Language">
            <button type="button" className={locale === "zh" ? "active" : ""} onClick={() => changeLocale("zh")} aria-pressed={locale === "zh"}>中</button>
            <button type="button" className={locale === "en" ? "active" : ""} onClick={() => changeLocale("en")} aria-pressed={locale === "en"}>EN</button>
          </div>
        </div>
      </header>

      <div className="draft-board solo-board" id="top">
        <section className="lineup-group enemy-group" aria-labelledby="enemy-heading">
          <div className="step-heading">
            <div>
              <h2 id="enemy-heading">{t.enemyTitle}</h2>
            </div>
            <div className="current-enemy current-lineup">
              <span>{t.enemyLineup}</span>
              <div className="mini-stack">
                {enemies.map((enemy) => <HeroPortrait hero={enemy} size="small" key={enemy.id} />)}
              </div>
              <b>{enemies.length}/{MAX_ENEMIES}</b>
            </div>
          </div>

          <div className="enemy-slots slots-enemy targeted" aria-label={t.selectedLineupLabel}>
            {Array.from({ length: MAX_ENEMIES }, (_, index) => {
              const selected = enemies[index];
              return selected ? (
                <button type="button" className="enemy-slot filled" key={selected.id} onClick={() => selectEnemy(selected)} aria-label={t.cancelHero(selected.name)}>
                  <span className="slot-number">{index + 1}</span>
                  <HeroPortrait hero={selected} size="small" />
                  <span className="slot-name">{selected.name}</span>
                  <span className="slot-remove">×</span>
                </button>
              ) : (
                <div className="enemy-slot empty" key={`empty-${index}`} aria-hidden="true">
                  <span className="slot-number">{index + 1}</span>
                  <span className="slot-plus">＋</span>
                  <span className="slot-name">{t.pending}</span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <div className="workspace">
        <aside className="result-panel" aria-labelledby="result-heading">
          <div className="lane-section">
            <div className="step-heading compact">
              <div>
                <h2>{t.laneTitle}</h2>
              </div>
            </div>
            <div className="lane-grid">
              {LANES.map((item) => (
                <button
                  type="button"
                  key={item.value}
                  className={lane === item.value ? "active" : ""}
                  onClick={() => changeLane(item.value)}
                  aria-pressed={lane === item.value}
                >
                  <span className="lane-icon">{item.icon}</span>
                  <strong>{locale === "zh" ? item.zh : item.en}</strong>
                </button>
              ))}
            </div>
            <div className="mode-controls" aria-label={t.scoreModeLabel}>
              <div className="mode-switch">
                <button type="button" className={scoreMode === "predicted" ? "active" : ""} onClick={() => changeScoreMode("predicted")} aria-pressed={scoreMode === "predicted"}>
                  {t.modePredicted}
                </button>
                <button type="button" className={scoreMode === "delta" ? "active" : ""} onClick={() => changeScoreMode("delta")} aria-pressed={scoreMode === "delta"}>
                  {t.modeDelta}
                </button>
              </div>
              {myPool.length > 0 && (
                <button
                  type="button"
                  className={`pool-filter-btn ${poolOnly ? "active" : ""}`}
                  onClick={() => setPoolOnly((current) => !current)}
                  aria-pressed={poolOnly}
                >
                  {t.poolOnly(myPool.length)}
                </button>
              )}
            </div>
          </div>

          <div className="ranking-heading">
            <h2 id="result-heading">{t.recommendationRanking}</h2>
            <span>{scoreMode === "predicted" ? t.rankScopePredicted : t.rankScopeDelta}</span>
          </div>
          {/* Keyboard focus lets the horizontal ranking scroll without a pointer. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <div className="winrate-ranking" ref={rankingRef} tabIndex={0} role="region" aria-label={t.recommendationRanking}>
            {!rankedHeroes.length && <div className="ranking-empty" role="status">
              <strong>
                {!enemies.length
                  ? t.startTitle
                  : poolOnly && allRankedHeroes.length > 0
                    ? t.poolEmptyTitle
                    : t.noCounterTitle}
              </strong>
              <p>
                {!enemies.length
                  ? t.startHelp
                  : poolOnly && allRankedHeroes.length > 0
                    ? t.poolEmptyHelp
                    : t.noCounterHelp}
              </p>
            </div>}
            {rankedHeroes.map((hero, index) => {
              const inPool = poolSet.has(hero.name);
              return (
                <button
                  type="button"
                  className={`ranking-card ${inPool ? "in-pool" : ""} ${inspectedHero === hero.name ? "inspected" : ""}`}
                  key={hero.id}
                  onClick={() => setInspectedHero(inspectedHero === hero.name ? null : hero.name)}
                  aria-expanded={inspectedHero === hero.name}
                  aria-controls="hero-evidence"
                  aria-label={t.heroDraftScore(hero.name, hero.predictedWr, hero.matchupDelta)}
                >
                  <span className="ranking-position">{index + 1}</span>
                  {inPool && <span className="pool-star" aria-hidden="true">★</span>}
                  <HeroPortrait hero={hero} />
                  <span className="ranking-name">{hero.name}</span>
                  {scoreMode === "predicted" ? (
                    <>
                      <strong>{hero.predictedWr.toFixed(1)}<small>%</small></strong>
                      <span className="ranking-sub">+{hero.matchupDelta.toFixed(1)}%</span>
                    </>
                  ) : (
                    <>
                      <strong>+{hero.matchupDelta.toFixed(1)}<small>%</small></strong>
                      <span className="ranking-sub">{hero.predictedWr.toFixed(1)}%</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          {rankedHeroes.length > 0 && <p className="ranking-hint">{t.swipeRanking}</p>}

          {mechanicTips.length > 0 && (
            <div className="mechanic-tips" role="note" aria-label={t.mechanicTitle}>
              {mechanicTips.map((tip) => (
                <p key={tip.id}>
                  <b>⚡ {tip.label}</b>
                  <span> ({tip.matchedEnemies.join(" / ")}) → </span>
                  <strong>{tip.counters.join(" · ")}</strong>
                </p>
              ))}
            </div>
          )}

          <div className="ranking-heading avoid-heading">
            <h2>{t.avoidTitle}</h2>
            <span>{t.avoidScope}</span>
          </div>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <div className="winrate-ranking avoid-ranking" ref={avoidRef} tabIndex={0} role="region" aria-label={t.avoidTitle}>
            {!avoidedHeroes.length && <div className="ranking-empty" role="status">
              <strong>{enemies.length ? t.noAvoidTitle : t.startTitle}</strong>
              <p>{enemies.length ? t.noAvoidHelp : t.startHelp}</p>
            </div>}
            {avoidedHeroes.map((hero, index) => (
              <button
                type="button"
                className={`ranking-card avoid-card ${inspectedHero === hero.name ? "inspected" : ""}`}
                key={hero.id}
                onClick={() => setInspectedHero(inspectedHero === hero.name ? null : hero.name)}
                aria-expanded={inspectedHero === hero.name}
                aria-controls="hero-evidence"
                aria-label={t.heroDraftScore(hero.name, hero.predictedWr, hero.matchupDelta)}
              >
                <span className="ranking-position">{index + 1}</span>
                {hero.laneThreat && <span className="lane-threat-badge">{t.sameLaneTag}</span>}
                <HeroPortrait hero={hero} />
                <span className="ranking-name">{hero.name}</span>
                {scoreMode === "predicted" ? (
                  <>
                    <strong>{hero.predictedWr.toFixed(1)}<small>%</small></strong>
                    <span className="ranking-sub avoid-sub">{hero.matchupDelta.toFixed(1)}%</span>
                  </>
                ) : (
                  <>
                    <strong>{hero.matchupDelta.toFixed(1)}<small>%</small></strong>
                    <span className="ranking-sub avoid-sub">{hero.predictedWr.toFixed(1)}%</span>
                  </>
                )}
              </button>
            ))}
          </div>
          {avoidedHeroes.length > 0 && <p className="ranking-hint">{t.avoidExplanation} · {t.avoidHint}</p>}

          <div id="hero-evidence" hidden={!inspected} className="hero-evidence">
            {inspected && <>
              <div className="evidence-heading">
                <h3>{inspected.name} · {t.evidence}</h3>
                <div className="evidence-actions">
                  <button
                    type="button"
                    className={`pool-toggle-btn ${poolSet.has(inspected.name) ? "active" : ""}`}
                    onClick={() => togglePoolHero(inspected.name)}
                  >
                    {poolSet.has(inspected.name) ? t.removeFromPool : t.addToPool}
                  </button>
                  <button type="button" onClick={() => setInspectedHero(null)}>{t.closeEvidence}</button>
                </div>
              </div>
              <p>
                {t.predictedWrLabel} {inspected.predictedWr.toFixed(1)}%
                {` · ${t.baseWrLabel} ${inspected.wr.toFixed(1)}%`}
                {` · ${t.deltaLabel} ${inspected.matchupDelta >= 0 ? "+" : ""}${inspected.matchupDelta.toFixed(1)}%`}
                {` · ${t.pickRateLabel} ${inspected.pr.toFixed(2)}%`}
              </p>
              <p>{t.rankingDefinition}</p>
              {reasons.length ? <ul className="reason-list">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul> : <p>{t.noPairEvidence}</p>}
            </>}
          </div>
        </aside>

        <section className={`picker-panel ${editingPool ? "editing-pool" : ""}`} aria-labelledby="pool-heading">
          <div className="pool-heading">
            <h2 id="pool-heading">{t.pickEnemy}</h2>
            <span>{editingPool ? t.tapToManagePool : t.tapToPick}</span>
          </div>

          <div className="picker-toolbar">
            <label className="search-box">
              <span aria-hidden="true">⌕</span>
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t.searchPlaceholder}
                autoComplete="off"
                aria-label={t.searchLabel}
              />
              {query ? <button onClick={() => setQuery("")} type="button" aria-label={t.clearSearch}>×</button> : <kbd>/</kbd>}
            </label>
            <button
              type="button"
              className={`manage-pool-btn ${editingPool ? "active" : ""}`}
              onClick={() => setEditingPool((current) => !current)}
              aria-pressed={editingPool}
            >
              {editingPool ? t.doneManagePool : t.managePool(myPool.length)}
            </button>
          </div>

          <div className="filter-stack">
            <div className="role-filters lane-filters" aria-label={t.laneFilterLabel}>
              {Object.entries(laneFilterLabels).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className={laneFilter === value ? "active" : ""}
                  aria-pressed={laneFilter === value}
                  onClick={() => setLaneFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="role-filters role-attr-filters" aria-label={t.roleFilterLabel}>
              {Object.entries(roleFilterLabels).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  className={roleFilter === value ? "active" : ""}
                  aria-pressed={roleFilter === value}
                  onClick={() => setRoleFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {!heroList.length && <p className="empty-search" role="status">{t.noSearchResults}</p>}
          <div className="hero-grid" aria-live="polite">
            {heroList.map((hero) => {
              const enemyIndex = enemies.findIndex((enemy) => enemy.name === hero.name);
              const inPool = poolSet.has(hero.name);
              return (
                <button
                  type="button"
                  className={`hero-tile ${enemyIndex >= 0 ? "selected selected-enemy" : ""} ${inPool ? "tile-in-pool" : ""}`}
                  key={hero.id}
                  onClick={() => onGridHeroClick(hero)}
                  aria-pressed={editingPool ? inPool : enemyIndex >= 0}
                >
                  <HeroPortrait hero={hero} />
                  <span>{hero.name}</span>
                  {inPool && <i className="tile-star" aria-hidden="true">★</i>}
                  {enemyIndex >= 0 && <i className="pick-order pick-enemy">{enemyIndex + 1}</i>}
                </button>
              );
            })}
          </div>
        </section>

        <section className="supporting-details" aria-label={t.dataDetails}>
          {DATA_META.sourceDateStatus === "future" && <p className="source-warning" role="status">{t.sourceClockWarning}</p>}
          <details className="data-details">
            <summary>{t.dataDetails} <span>PATCH {DATA_META.patch} · {DATA_META.fetchedAt.slice(0, 10)}</span></summary>
            <p className="formula-note">{t.rankingDefinition}</p>
            <p className="formula-note">{t.dataFetched}: {DATA_META.fetchedAt} · {HEROES.length} {t.heroUnit}</p>
            <p className="formula-note">{t.statsSourceTime}: {DATA_META.sourceUpdatedAt}</p>
            <p className="formula-note">{t.counterSourceTime}: {MATCHUP_META.counterSourceOldest} – {MATCHUP_META.counterSourceNewest}</p>
            <p className="disclaimer">{t.rankingDisclaimer}</p>
          </details>
        </section>
      </div>
    </main>
  );
}
