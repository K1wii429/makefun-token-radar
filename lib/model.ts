// Token Launch Radar scoring model (radar-2).
//
// Reads a sealed DefiLlama protocol snapshot and produces a deterministic ranked board of every
// rankable pre-token protocol alongside structured farm plans and dashboard data.
//
// Valuation rules:
//   - Implied value derives strictly from the snapshot's own figures; no protocol is ever
//     special-cased by name, and one function scores every row.
//   - Protocols that already record a token (any non-null mcap_usd, gecko_id, or symbol) are
//     excluded from the pre-token ranking and kept separate in the live-token reference set.
//
// Formula (MODEL_VERSION = 'radar-2'):
//   base         = tvl_usd * base_multiple
//   growth_pct   = clamp(change_7d ?? 0, growth_floor, growth_cap)
//   growth_mult  = 1 + (growth_pct / 100) * growth_weight
//   age_eff      = age_days ?? unknown_age_days
//   maturity     = maturity_floor + (min(max(age_eff, 0), maturity_days) / maturity_days) * maturity_range
//   chain_mult   = 1 + chain_breadth_weight * ln(1 + chains.length)
//   cat_rate     = tokenized_in_category / total_in_category   (computed at runtime from the snapshot)
//   cat_mult     = category_rate_floor + category_rate_range * cat_rate
//   implied_usd  = max(1, round(base * growth_mult * maturity * chain_mult * cat_mult))
//
// Default constants (MODEL):
//   base_multiple        = 0.25   (baseline FDV-to-TVL anchor)
//   growth_weight        = 0.5    (sensitivity to clamped 7-day TVL momentum)
//   growth_floor         = -60    (per cent floor on 7-day change)
//   growth_cap           = 120    (per cent cap on 7-day change)
//   maturity_floor       = 0.6    (minimum maturity multiplier for brand-new protocols)
//   maturity_range       = 0.4    (additional maturity weight up to maturity_days)
//   maturity_days        = 1095   (3-year full-maturity horizon in days)
//   unknown_age_days     = 365    (neutral age fallback when listed_at is null)
//   chain_breadth_weight = 0.04   (log-scaled reward for multi-chain deployment)
//   category_rate_floor  = 0.8    (minimum category token-rate multiplier at 0% tokenized)
//   category_rate_range  = 0.4    (multiplier span from 0% to 100% category token-rate -> 0.8..1.2)

/** One protocol record from snapshot.json: the exact ten fields in the sealed input. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** Sealed snapshot document read from input/snapshot.json. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Exported model constants; every multiplier is explicit and transparent. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_breadth_weight: number;
  category_rate_floor: number;
  category_rate_range: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_breadth_weight: 0.04,
  category_rate_floor: 0.8,
  category_rate_range: 0.4,
};

export const MODEL_VERSION = 'radar-2';

/** Number of live-token protocols included in the dashboard's Live Token reference table. */
export const LIVE_ROWS = 30;

/** Runtime token-rate statistics computed per category directly from the snapshot. */
export interface CategoryTokenStat {
  tokenized: number;
  total: number;
  rate: number;
}

/** Structured farm step before formatting into a single gate-checked string. */
export interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** Detailed breakdown of every factor used to score one protocol. */
export interface ScoreBreakdown {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  categoryTokenRate: number;
  categoryMult: number;
  age: number | null;
}

/** Full ranked row written to board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_count: number;
    chain_multiplier: number;
    category_token_rate: number;
    category_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** Compact pre-token row written to data.js for the dashboard. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  category_token_rate: number;
  category_multiplier: number;
  farm_steps: string[];
}

/** Live-token reference row kept separate from the pre-token ranking. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Full payload serialized as window.RADAR in data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  total_protocols: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  below_floor_size: number;
  live_size: number;
  category_token_rates: Record<string, { tokenized: number; total: number }>;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Raised when snapshot.json fails structural validation. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const UNCATEGORIZED_KEY = '__uncategorized__';
const MAX_IMPLIED_USD = 100_000_000_000_000;
const SLUG_PATTERN = /^[^\s]{1,128}$/;

/** DefiLlama version-marker pattern: names ending in a version tag denote a versioned deployment. */
export const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

const compareCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function categoryKey(category: string | null): string {
  return category === null || category === '' ? UNCATEGORIZED_KEY : category;
}

/** Whole days elapsed between listed_at and as_of (clamped at 0), or null when unavailable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const endMs = Date.parse(`${asOf}T00:00:00Z`);
  const startMs = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs)) return null;
  return Math.max(0, Math.floor((endMs - startMs) / DAY_MS));
}

/** True when DefiLlama records no token (market cap, CoinGecko id, and ticker are all null). */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when a protocol is eligible for the pre-token radar: no token, not a CEX, not a versioned deployment. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/**
 * Compute per-category token-launch rates directly from the snapshot.
 * For each category, rate = (protocols in snapshot with a token) / (total protocols in snapshot in that category).
 */
export function computeCategoryTokenRates(protocols: SnapshotProtocol[]): Map<string, CategoryTokenStat> {
  const counts = new Map<string, { tokenized: number; total: number }>();
  for (const p of protocols) {
    const key = categoryKey(p.category);
    let entry = counts.get(key);
    if (entry === undefined) {
      entry = { tokenized: 0, total: 0 };
      counts.set(key, entry);
    }
    entry.total += 1;
    if (!isPreToken(p)) entry.tokenized += 1;
  }
  const rates = new Map<string, CategoryTokenStat>();
  for (const key of [...counts.keys()].sort(compareCodeUnit)) {
    const { tokenized, total } = counts.get(key)!;
    rates.set(key, { tokenized, total, rate: total > 0 ? tokenized / total : 0 });
  }
  return rates;
}

/** Compute the overall snapshot token-rate as a neutral fallback if a category is absent. */
function overallTokenRate(protocols: SnapshotProtocol[]): number {
  if (protocols.length === 0) return 0.5;
  let tokenized = 0;
  for (const p of protocols) {
    if (!isPreToken(p)) tokenized += 1;
  }
  return tokenized / protocols.length;
}

/**
 * Score one protocol strictly from snapshot figures under `model` and snapshot-derived `categoryRates`.
 * Never inspects protocol names or slugs.
 */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  categoryRates: Map<string, CategoryTokenStat>,
  fallbackCategoryRate = 0.5,
): ScoreBreakdown {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finiteOr(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;

  const ageForModel = age ?? model.unknown_age_days;
  const clampedAge = Math.min(Math.max(ageForModel, 0), model.maturity_days);
  const maturityMult = model.maturity_floor + (clampedAge / model.maturity_days) * model.maturity_range;

  const chainMult = 1 + model.chain_breadth_weight * Math.log(1 + protocol.chains.length);

  const stat = categoryRates.get(categoryKey(protocol.category));
  const categoryTokenRate = stat !== undefined ? stat.rate : fallbackCategoryRate;
  const categoryMult = model.category_rate_floor + model.category_rate_range * categoryTokenRate;

  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult * categoryMult));

  return {
    implied,
    growthPct,
    growthMult,
    maturityMult,
    chainMult,
    categoryTokenRate,
    categoryMult,
    age,
  };
}

/** Primary chain label from the protocol's chain list. */
function primaryChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its primary chain';
}

/** Capital allocation tiered strictly by protocol TVL ($50 / $100 / $150 / $250). */
export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** Qualifying hold duration in days derived from protocol age (younger protocols require longer windows). */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Category-driven primary deployment action and weekly activity cadence. */
function categoryPlan(
  p: SnapshotProtocol,
  capital: number,
  chain: string,
): { deploy: string; weekly: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const multiNote = p.chains.length > 1 ? ` (its largest of ${p.chains.length} chains)` : '';

  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    const borrowAmt = Math.round(capital * 0.25);
    return {
      deploy: `Supply $${capital} USDC as collateral in ${name} on ${chain}${multiNote}, and optionally borrow $${borrowAmt} (25% LTV, keeping health factor above 2.5) to register both lender and borrower activity.`,
      weekly: `Run 1 weekly action on ${name}: repay or adjust $10 of the borrow position, claim accrued supply yield, or re-supply accrued interest on ${chain}.`,
    };
  }
  if (c.includes('dex') || c.includes('liquidity') || c.includes('farm') || c.includes('yield')) {
    const half = Math.round(capital / 2);
    return {
      deploy: `Provide $${capital} of liquidity ($${half} per side in a deep major or stablecoin pair) to ${name}'s main pool on ${chain}${multiNote} with slippage tolerance capped at 0.5%.`,
      weekly: `Execute 1 qualifying action each week on ${name}: route a $15-$25 swap through the pool or harvest and compound LP fees on ${chain}.`,
    };
  }
  if (c.includes('bridge')) {
    const leg = Math.round(capital / 2);
    return {
      deploy: `Bridge $${capital} USDC across ${chain}${multiNote} via ${name} in 2 separate $${leg} transfers spaced 24 hours apart, then hold the bridged balance on the destination chain.`,
      weekly: `Complete 1 cross-chain transfer of $20-$30 through ${name} each week across active routes to establish multi-week bridge volume.`,
    };
  }
  if (c.includes('stak') || c.includes('btc')) {
    return {
      deploy: `Stake or deposit $${capital} of the native or BTC staking asset via ${name} on ${chain}${multiNote} and hold the liquid staking or restaking receipt token in the same wallet.`,
      weekly: `Perform 1 weekly on-chain touchpoint on ${name}: verify accrued staking points, compound or claim rewards, or delegate $10 of additional stake on ${chain}.`,
    };
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis')) {
    const notional = capital;
    return {
      deploy: `Deposit $${capital} USDC as margin into ${name} on ${chain}${multiNote} and open a low-leverage 1x-2x hedged or $${notional}-notional position with a tight stop-loss.`,
      weekly: `Place 1 small-notional ($25-$50) maker limit fill or funding-rate rebalance each week on ${name} to maintain consecutive active trading weeks.`,
    };
  }
  if (c.includes('prediction')) {
    const ticket = Math.max(15, Math.round(capital / 3));
    return {
      deploy: `Fund $${capital} USDC on ${name} via ${chain}${multiNote} and allocate $${ticket} each across 3 liquid active markets with tight bid-ask spreads.`,
      weekly: `Place or rebalance 1 small ($15-$20) limit order each week on ${name} and settle resolved positions promptly.`,
    };
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('index') || c.includes('cedefi')) {
    return {
      deploy: `Deposit $${capital} USDC into an active ${name} curated vault or index strategy on ${chain}${multiNote} and retain the vault share tokens without transferring them.`,
      weekly: `Check vault utilization once per week on ${name} and add $10 or rebalance shares across an eligible strategy on ${chain}.`,
    };
  }
  if (c.includes('stable')) {
    return {
      deploy: `Mint or deposit $${capital} of ${name}'s stablecoin on ${chain}${multiNote} and stake it in the protocol's primary savings or stability module.`,
      weekly: `Make 1 weekly touchpoint on ${name}: claim stability yield, compound $10 of stablecoin, or execute a small mint/redeem check on ${chain}.`,
    };
  }
  if (c.includes('rwa')) {
    return {
      deploy: `Allocate $${capital} USDC into ${name}'s tokenized yield or treasury instrument on ${chain}${multiNote} and hold the receipt asset continuously.`,
      weekly: `Verify accrued yield once per week on ${name} and execute 1 small qualifying interaction (claim coupon or add $10) on ${chain}.`,
    };
  }
  if (c.includes('insurance')) {
    return {
      deploy: `Purchase $${capital} of protocol cover or stake $${capital} in an underwriting pool on ${name} via ${chain}${multiNote} for a full coverage term.`,
      weekly: `Review cover status once per week on ${name} and participate in 1 claim-assessment vote or staking reward claim on ${chain}.`,
    };
  }
  if (c.includes('payment') || c.includes('card') || c.includes('otc')) {
    const half = Math.round(capital / 2);
    return {
      deploy: `Fund $${capital} USDC into ${name} on ${chain}${multiNote} and settle 2 real transfers or fills of $${half} each using the protocol's native rail.`,
      weekly: `Complete 1 settled payment or $15-$25 transfer each week through ${name} on ${chain} to build recurring usage history.`,
    };
  }
  if (c.includes('governance') || c.includes('chain')) {
    return {
      deploy: `Deposit $${capital} USDC into ${name}'s core ecosystem pool or incentive gauge on ${chain}${multiNote} and keep the position active.`,
      weekly: `Cast 1 governance or gauge vote or claim weekly incentives on ${name} via ${chain} to record consistent participation.`,
    };
  }
  return {
    deploy: `Deposit $${capital} USDC into ${name}'s primary contract on ${chain}${multiNote} and keep the position open without moving receipts between wallets.`,
    weekly: `Complete 1 qualifying on-chain action each week on ${name} (a $10 top-up, swap, claim, or governance vote) on ${chain}.`,
  };
}

/** Format one FarmStep into a gate-compliant 20..600 character string. */
export function formatStep(step: FarmStep): string {
  let text = `${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (text.length > 600) text = `${text.slice(0, 597)}...`;
  if (text.length < 20) text = `${text} Hold position and verify on-chain.`;
  return text;
}

/**
 * Generate 6 concrete, quantified farming steps for any protocol strictly from its
 * category, primary chain, TVL tier, and age. No slogans, no protocol-name special cases.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const weeks = Math.max(4, Math.ceil(hold / 7));
  const setupGas = capital >= 150 ? 8 : 4;
  const weeklyGas = capital >= 150 ? 3 : 2;
  const gasReserve = setupGas + weeklyGas * weeks + 5;
  const totalFunding = capital + gasReserve;
  const { deploy, weekly } = categoryPlan(p, capital, chain);

  return [
    {
      action: `Create a dedicated fresh wallet on ${chain} funded only with $${totalFunding} ($${capital} principal plus $${gasReserve} gas reserve), store its seed phrase offline, and grant zero approvals to unrelated contracts.`,
      cost: `~$2 gas to fund the fresh wallet`,
      time: `10 minutes`,
    },
    {
      action: deploy,
      cost: `$${capital} principal plus ~$${setupGas} gas`,
      time: `15 minutes to execute`,
    },
    {
      action: weekly,
      cost: `~$${weeklyGas} gas per week (~$${weeklyGas * weeks} over ${weeks} weeks)`,
      time: `10 minutes per week`,
    },
    {
      action: `Hold the $${capital} position continuously for at least ${hold} days so the wallet spans ${Math.ceil(hold / 15)} bi-weekly snapshot windows without triggering short-term sybil filters.`,
      cost: `$${capital} capital locked for ${hold} days ($0 extra gas while held)`,
      time: `${hold} days`,
    },
    {
      action: `Before unwinding after day ${hold}, check token or points eligibility strictly via ${p.name}'s official app and docs bookmarked on day 1; never sign blind permit requests, never pay third-party claim fees, and revoke stale approvals on exit.`,
      cost: `$0 to verify, ~$2 gas to revoke token allowances`,
      time: `10 minutes`,
    },
    {
      action: `Log the fresh wallet address, ${chain} deposit and exit tx hashes, exact dates, $${capital} principal, and cumulative gas (~$${gasReserve}) in a local farm log for cost-basis tracking and repeatable unwind.`,
      cost: `$0`,
      time: `5 minutes per session`,
    },
  ];
}

/** Build the complete ranked board: all watchlist slugs plus every rankable pre-token protocol below the snapshot floor. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  const watchSet = new Set<string>(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  // 1. Always include every watchlist slug first (hard floor).
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  // 2. Include every rankable pre-token protocol below the snapshot floor_usd (early radar).
  // Above-floor non-watchlist rows are wrapped/staked/bridged products of already-trading tokens and are excluded.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) {
      chosen.set(p.slug, p);
    }
  }

  // Compute snapshot-wide category token rates at runtime.
  const categoryRates = computeCategoryTokenRates(snapshot.protocols);
  const fallbackRate = overallTokenRate(snapshot.protocols);

  const scored = [...chosen.values()].map((p) => ({
    p,
    score: impliedValue(p, snapshot.as_of, model, categoryRates, fallbackRate),
  }));

  // Deterministic sort: implied value descending, ties broken by slug ascending (code-unit order).
  scored.sort((a, b) => b.score.implied - a.score.implied || compareCodeUnit(a.p.slug, b.p.slug));

  return scored.map(({ p, score }, idx) => ({
    rank: idx + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    on_watchlist: watchSet.has(p.slug),
    age_days: score.age,
    implied_value_usd: score.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: score.growthPct,
      growth_multiplier: round4(score.growthMult),
      maturity_multiplier: round4(score.maturityMult),
      chain_count: p.chains.length,
      chain_multiplier: round4(score.chainMult),
      category_token_rate: round4(score.categoryTokenRate),
      category_multiplier: round4(score.categoryMult),
      age_days: score.age,
    },
    farm_steps: farmSteps(p, score.age).map(formatStep),
  }));
}

/** Live-token non-CEX protocols sorted deterministically by market cap desc, TVL desc, slug asc. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort(
      (a, b) =>
        (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) ||
        b.tvl_usd - a.tvl_usd ||
        compareCodeUnit(a.slug, b.slug),
    )
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** Compact row representation written into window.RADAR. */
export function toRadarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    on_watchlist: row.on_watchlist,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    category_token_rate: row.model.category_token_rate,
    category_multiplier: row.model.category_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Build both board.json rows and the full dashboard data payload from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const categoryRates = computeCategoryTokenRates(snapshot.protocols);

  const category_token_rates: Record<string, { tokenized: number; total: number }> = {};
  for (const [cat, stat] of categoryRates.entries()) {
    category_token_rates[cat] = { tokenized: stat.tokenized, total: stat.total };
  }

  const earlyCount = board.filter((r) => !r.on_watchlist).length;
  const belowFloorCount = board.filter((r) => r.tvl_usd < snapshot.floor_usd).length;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    total_protocols: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlyCount,
    below_floor_size: belowFloorCount,
    live_size: live.length,
    category_token_rates,
    rows: board.map(toRadarRow),
    live,
  };

  return { board, radar };
}

/** Parse and validate snapshot.json into a typed Snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json root must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.as_of)) {
    throw new SnapshotError('snapshot.json is missing a YYYY-MM-DD as_of date');
  }
  if (typeof obj.source !== 'string') {
    throw new SnapshotError('snapshot.json is missing a source string');
  }
  if (typeof obj.floor_usd !== 'number' || !Number.isSafeInteger(obj.floor_usd) || obj.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json is missing a positive integer floor_usd');
  }
  if (!Array.isArray(obj.protocols)) {
    throw new SnapshotError('snapshot.json is missing a protocols array');
  }
  if (!Array.isArray(obj.watchlist) || obj.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json is missing a string[] watchlist');
  }

  const protocols: SnapshotProtocol[] = obj.protocols.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`snapshot.json protocol[${idx}] is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol[${idx}] lacks a valid slug, name, or tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });

  return {
    as_of: obj.as_of,
    source: obj.source,
    floor_usd: obj.floor_usd,
    protocols,
    watchlist: obj.watchlist as string[],
  };
}

/**
 * Validate a board against all gate invariants.
 * Returns null if valid, or a descriptive error string naming the first failing rule.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board has ${board.length} rows (gate requires 100..4000)`;
  }

  const validSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seenSlugs = new Set<string>();
  for (const r of board) {
    if (!SLUG_PATTERN.test(r.slug)) return `invalid slug "${r.slug}"`;
    if (!validSlugs.has(r.slug)) return `slug "${r.slug}" is not present in snapshot.protocols`;
    if (seenSlugs.has(r.slug)) return `duplicate slug "${r.slug}" in board`;
    seenSlugs.add(r.slug);
    if (typeof r.name !== 'string' || r.name.trim().length === 0) return `row "${r.slug}" has an empty name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > MAX_IMPLIED_USD) {
      return `row "${r.slug}" has out-of-range implied_value_usd ${r.implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row "${r.slug}" has ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 0} farm steps (gate requires 3..12)`;
    }
    for (let i = 0; i < r.farm_steps.length; i++) {
      const trimmed = r.farm_steps[i]!.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `row "${r.slug}" farm step ${i + 1} has length ${trimmed.length} (gate requires 20..600)`;
      }
    }
  }

  const missingWatchlist = snapshot.watchlist.filter((slug) => !seenSlugs.has(slug));
  if (missingWatchlist.length > 0) {
    return `board misses ${missingWatchlist.length} watchlist slug(s): ${missingWatchlist.slice(0, 5).join(', ')}`;
  }

  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) {
      return `ranks are not contiguous 1..${byRank.length}: expected ${i + 1}, got ${byRank[i]!.rank}`;
    }
  }

  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `implied_value_usd rises with rank: rank ${byRank[i]!.rank} (${byRank[i]!.implied_value_usd}) > rank ${byRank[i - 1]!.rank} (${byRank[i - 1]!.implied_value_usd})`;
    }
  }

  if (byRank.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return `all ${byRank.length} rows share one implied value ($${byRank[0]!.implied_value_usd})`;
  }

  return null;
}

/** Serialize radar data as a self-contained browser script with no network dependencies. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
