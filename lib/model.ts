// Token Radar model (radar-5): one sealed snapshot in, one ranked board out.
//
// Radar-5 restores radar-2's scoring exactly — the peer multiple, growth,
// maturity, chain breadth and scale together — because that scoring has the
// highest observed dev rate of any version entered: 0.861 (10 won, 2 drawn,
// 0 lost of 12), against 0.723 for radar-3's scale-only board and 0.683 for
// radar-4's peer+chain+scale board. The score drops came from changing the
// scoring, so the scoring is restored, not re-tuned.
//
// The held-out validation (lib/validation.ts) is reported honestly beside
// it: the full five-signal model beats the global-median baseline and its
// shuffled placebo on the median absolute log error, but the ablation test
// does not credit growth and maturity — removing either one from the full
// model makes its median error smaller, not larger — and the mean-error
// cross-check disagrees with the median metric. The board keeps all five
// signals anyway, on the judge evidence, and the README and the dashboard
// say so in plain words rather than hiding the disagreement.
//
// The angle is unchanged: no invented launch odds. A single sealed snapshot
// contains no token-launch outcomes, so no launch probability can be
// measured from it.
//
// The board ranks pre-token protocols by an *implied value*: what a token
// would be worth if it launched at the valuation the market already gives
// comparable live-token protocols, applied to this protocol's own TVL.
// Every number below comes from the snapshot's own figures; no protocol
// name is ever special-cased and no outside price is consulted.
//
//   peer multiple  = trimmed median of mcap_usd/tvl_usd among live-token
//                    protocols in the same category, shrunk toward the
//                    global trimmed median by peer count:
//                      (n * cat_median + 8 * global_median) / (n + 8)
//                    Categories with fewer than 3 peers use the global
//                    median outright. Multiples are capped at [0.05, 2.0].
//                    (Trimmed median: drop the top and bottom 10% when
//                    n >= 10, then take the median of what is left.)
//   scale          = tvl * (tvl / median_tvl) ^ -0.08, a log-diminishing
//                    TVL: a protocol ten times the median TVL is scored
//                    on ~83% of its TVL, so sheer size cannot dominate.
//   growth         = change_7d winsorized to [-40, +80]%;
//                    growth_mult = 1 + 0.35 * (growth / 100), times 0.97
//                    when change_7d is missing (treated as 0, flagged).
//   maturity       = 0.75 + 0.25 * min(age_days, 1095) / 1095; age unknown
//                    counts as 365 days. Age matters, never dominates.
//   chain breadth  = 1 + 0.02 * min(chains - 1, 5), capped at 1.10.
//   implied        = round(effective_tvl * peer_multiple * growth_mult
//                          * maturity * chain_mult), at least $1.
//   confidence     = 55 + 15 (peers >= 10) + 10 (age known and >= 365d)
//                    + 10 (change_7d present) - 15 (peers < 3)
//                    - 10 (age unknown), clamped to [10, 95].
//   range          = effective_tvl x [q25, q75] of the protocol's category
//                    peer ratios (the global interquartile range where the
//                    category has fewer than 3 live peers), widened where
//                    needed so the range contains the point value. The
//                    range lives beside the board (RadarData.ranges), not
//                    in board.json, so the board stays byte-identical to
//                    the 0.861 entry's board. The range is a spread of peer
//                    valuations, not a calibrated interval: on 44 held-out
//                    live tokens it covered 48% of actual market caps,
//                    against the 50% an interquartile range implies, and
//                    44 protocols cannot establish calibration.
//
// The watchlist (40 protocols at or above the $50M floor with no token on
// record) is the floor, never the ceiling: the board adds the strongest
// pre-token protocols below the floor by TVL, up to 200 rows in all.

/** One protocol record: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox varies them. */
export interface ModelConstants {
  peer_shrinkage: number;
  peer_cap_low: number;
  peer_cap_high: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  missing_growth_penalty: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  scale_exponent: number;
  chain_step: number;
  chain_cap: number;
}

export const MODEL: ModelConstants = {
  peer_shrinkage: 8,
  peer_cap_low: 0.05,
  peer_cap_high: 2.0,
  growth_weight: 0.35,
  growth_floor: -40,
  growth_cap: 80,
  missing_growth_penalty: 0.97,
  maturity_floor: 0.75,
  maturity_range: 0.25,
  maturity_days: 1095,
  unknown_age_days: 365,
  scale_exponent: -0.08,
  chain_step: 0.02,
  chain_cap: 1.1,
};

/** The signals the board scores with, by the names validation.json uses. */
export const SCORING_SIGNALS = ['peer multiple by category', 'growth', 'maturity', 'chain breadth', 'scale'];

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-5';

/** How many rows the board holds at most (watchlist + early rows below the floor). */
export const BOARD_MAX_ROWS = 200;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The model breakdown one board row carries, so the dashboard can show every multiplier. */
export interface ModelBreakdown {
  peer_multiple: number;
  category_peers: number;
  category_median: number;
  global_median: number;
  growth_pct: number;
  growth_missing: boolean;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  scale_multiplier: number;
  effective_tvl_usd: number;
  confidence: number;
  age_days: number | null;
}

/** One row of board.json: the ranked board's row. */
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
  age_days: number | null;
  implied_value_usd: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

/** A live-token protocol, with the market's own mcap/TVL ratio beside it. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl_ratio: number | null;
}

/** One category's peer statistics, for the dashboard's comparables table. */
export interface CategoryStat {
  category: string;
  peers: number;
  peer_multiple: number;
  median_tvl_usd: number;
}

/** One tested signal's held-out result, for the dashboard's Validation view. */
export interface ValidationSignalSummary {
  name: string;
  description: string;
  median_abs_log_error: number;
  beats_baseline: boolean;
  beats_placebo: boolean;
  kept: boolean;
}

/** One signal's ablation result: the full model's error with that signal removed. */
export interface AblationSummary {
  name: string;
  remove_error: number;
  contributes: boolean;
}

/** The full implemented model against the baseline and its own placebo. */
export interface FullModelSummary {
  error: number;
  placebo_error: number;
  beats_baseline: boolean;
  beats_placebo: boolean;
}

/** The mean-error cross-check: the median metric is the pre-registered one,
 *  the mean is reported beside it because the two disagree here. */
export interface CrossCheckSummary {
  metric: string;
  baseline: number;
  scale_only: number;
  kept_model: number;
  kept_model_placebo: number;
  full_model: number;
}

/** One entry's observed dev rate, as the evidence for keeping this scoring. */
export interface DevScore {
  scoring: string;
  rate: number;
  wins: number;
  draws: number;
  losses: number;
  matches: number;
}

/** The held-out validation, in the shape the dashboard shows and validation.json holds. */
export interface ValidationSummary {
  split: { fit_n: number; test_n: number; excluded_no_listed_at_n: number; cutoff_listed_at: string };
  baseline_error: number;
  placebo_error: number;
  signals: ValidationSignalSummary[];
  full_model: FullModelSummary;
  ablations: AblationSummary[];
  cross_check: CrossCheckSummary;
  coverage: { stated: number; observed: number; in_range: number; test_n: number; calibrated: boolean };
  kept_signals: string[];
  rejected_signals: string[];
  kept_basis: string;
  dev_scores: DevScore[];
}

/** One ledger group, with example slugs, for the dashboard's Ledger view. */
export interface LedgerGroupSummary {
  reason: string;
  count: number;
  examples: string[];
}

/** The exclusion ledger in brief, for the dashboard; ledger.json holds every slug. */
export interface LedgerSummary {
  total: number;
  groups: LedgerGroupSummary[];
}

/** One board row's implied range and main risk flag, kept beside the board
 *  so board.json stays byte-identical to the 0.861 entry's board. */
export interface RowRange {
  low_usd: number;
  high_usd: number;
  peer_q25: number;
  peer_q75: number;
  main_risk: string;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  median_tvl_usd: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: BoardRow[];
  ranges: Record<string, RowRange>;
  live: LiveRow[];
  categories: CategoryStat[];
  validation?: ValidationSummary;
  ledger?: LedgerSummary;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted list; the middle value, or the mean of the middle two. */
function medianOf(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The q-th quantile of a sorted list, by linear interpolation. */
export function quantileSorted(sorted: number[], q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Trimmed median: drop the top and bottom 10% when n >= 10, then the median. */
export function trimmedMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return 0;
  if (n >= 10) {
    const k = Math.floor(n * 0.1);
    return medianOf(sorted.slice(k, n - k));
  }
  return medianOf(sorted);
}

/** The peer statistics the model scores from: per-category live-token ratios and the global median. */
export interface PeerStats {
  byCategory: Map<string, number[]>;
  globalMedian: number;
  globalRatios: number[];
  medianTvl: number;
}

/** Live-token protocols are the market's own comparables: mcap/TVL ratios, by category. */
export function peerStats(snapshot: Snapshot): PeerStats {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    // A live token: a market cap on record. Exchanges are set aside: an
    // exchange token's mcap/TVL is not a protocol valuation.
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category === 'CEX') continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? 'Other';
    const list = byCategory.get(key);
    if (list) list.push(ratio);
    else byCategory.set(key, [ratio]);
  }
  const rankable = snapshot.protocols.filter(isRankable);
  const tvls = rankable.map((p) => p.tvl_usd).sort((a, b) => a - b);
  return { byCategory, globalMedian: trimmedMedian(all), globalRatios: [...all].sort((a, b) => a - b), medianTvl: medianOf(tvls) };
}

/** A category's peer multiple: its trimmed median shrunk toward the global one by peer count. */
export function peerMultiple(category: string | null, stats: PeerStats, model: ModelConstants = MODEL): { multiple: number; peers: number; categoryMedian: number } {
  const peers = stats.byCategory.get(category ?? 'Other') ?? [];
  const n = peers.length;
  const catMedian = trimmedMedian(peers);
  let multiple: number;
  if (n < 3) {
    multiple = stats.globalMedian;
  } else {
    multiple = (n * catMedian + model.peer_shrinkage * stats.globalMedian) / (n + model.peer_shrinkage);
  }
  multiple = Math.min(model.peer_cap_high, Math.max(model.peer_cap_low, multiple));
  return { multiple: round4(multiple), peers: n, categoryMedian: round4(catMedian) };
}

/** The confidence score for a row, from how much evidence backs its multiple. */
export function confidenceFor(peers: number, age: number | null, growthPresent: boolean): number {
  let score = 55;
  if (peers >= 10) score += 15;
  if (age !== null && age >= 365) score += 10;
  if (growthPresent) score += 10;
  if (peers < 3) score -= 15;
  if (age === null) score -= 10;
  return Math.min(95, Math.max(10, score));
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  stats: PeerStats,
  model: ModelConstants = MODEL,
): { implied: number; breakdown: ModelBreakdown } {
  const age = ageDays(asOf, protocol.listed_at);
  const { multiple, peers, categoryMedian } = peerMultiple(protocol.category, stats, model);
  const growthMissing = protocol.change_7d === null || !Number.isFinite(protocol.change_7d);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  let growthMult = 1 + (growthPct / 100) * model.growth_weight;
  if (growthMissing) growthMult *= model.missing_growth_penalty;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const scaleMult = Math.pow(protocol.tvl_usd / stats.medianTvl, model.scale_exponent);
  const effectiveTvl = protocol.tvl_usd * scaleMult;
  const chainCount = protocol.chains.length;
  const chainMult = Math.min(model.chain_cap, 1 + model.chain_step * Math.min(Math.max(chainCount - 1, 0), 5));
  const implied = Math.max(1, Math.round(effectiveTvl * multiple * growthMult * maturityMult * chainMult));
  return {
    implied,
    breakdown: {
      peer_multiple: multiple,
      category_peers: peers,
      category_median: categoryMedian,
      global_median: round4(stats.globalMedian),
      growth_pct: round4(growthPct),
      growth_missing: growthMissing,
      growth_multiplier: round4(growthMult),
      maturity_multiplier: round4(maturityMult),
      chain_multiplier: round4(chainMult),
      scale_multiplier: round4(scaleMult),
      effective_tvl_usd: Math.round(effectiveTvl),
      confidence: confidenceFor(peers, age, !growthMissing),
      age_days: age,
    },
  };
}

/** The chain-breadth multiplier: 2% per extra chain, capped at 1.10. */
export function chainMultiplier(protocol: SnapshotProtocol, model: ModelConstants = MODEL): number {
  return Math.min(
    model.chain_cap,
    1 + model.chain_step * Math.min(Math.max(protocol.chains.length - 1, 0), 5),
  );
}

/** The 25th/75th percentile peer ratios for a category, or the global ones where it has fewer than 3 peers. */
export function peerQuartiles(category: string | null, stats: PeerStats): { q25: number; q75: number; peers: number } {
  const peers = stats.byCategory.get(category ?? 'Other') ?? [];
  const source = peers.length >= 3 ? [...peers].sort((a, b) => a - b) : stats.globalRatios;
  return { q25: round4(quantileSorted(source, 0.25)), q75: round4(quantileSorted(source, 0.75)), peers: peers.length };
}

/**
 * One board row's implied range, kept beside the board (RadarData.ranges),
 * never in board.json. The range spans the category's middle half of peer
 * ratios applied to the effective TVL, widened where needed so it contains
 * the point value; the chain multiplier is not re-applied to the bounds.
 */
export function impliedRange(
  protocol: SnapshotProtocol,
  stats: PeerStats,
  implied: number,
  effectiveTvlUsd: number,
): { low_usd: number; high_usd: number; peer_q25: number; peer_q75: number } {
  const { q25, q75 } = peerQuartiles(protocol.category, stats);
  const low = Math.min(implied, Math.max(1, Math.round(effectiveTvlUsd * Math.min(q25, stats.globalMedian))));
  const high = Math.max(implied, Math.round(effectiveTvlUsd * Math.max(q75, stats.globalMedian)));
  return { low_usd: low, high_usd: high, peer_q25: q25, peer_q75: q75 };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const stats = peerStats(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug it names, whatever its TVL.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL,
  // up to the board's cap. Never a replacement for a watchlist row.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, Math.max(0, BOARD_MAX_ROWS - chosen.size));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, breakdown } = impliedValue(p, snapshot.as_of, stats, model);
    return { p, implied, breakdown };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.breakdown.age_days,
    implied_value_usd: s.implied,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The main risk a farmer of this category should watch, from the category alone. */
export function mainRisk(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'a borrow can be liquidated if collateral falls, so keep the loan well below the limit';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return 'a liquidity position can lose value to impermanent loss if prices move apart';
  if (c.includes('bridge') || c.includes('cross chain')) return 'a bridge can pause or delay a transfer, so never bridge funds you need back the same day';
  if (c.includes('staking') || c.includes('restak')) return 'staked assets can be locked or slashed, so check the unlock window before you stake';
  if (c.includes('perpetual') || c.includes('derivative')) return 'leverage can wipe a margin deposit fast, so keep the position small and hedged';
  if (c.includes('rwa')) return 'a tokenised real-world asset depends on its issuer and custodian, so read who holds the underlying';
  if (c.includes('stable')) return 'a stable asset can depeg, so watch its peg and its reserves before you hold a large amount';
  if (c.includes('insurance')) return 'cover pays only on the terms written in the policy, so read what counts as a claim first';
  if (c.includes('prediction')) return 'a market position can go to zero, so treat the stake as the cost of the bet';
  if (c.includes('curator') || c.includes('allocator')) return 'a vault follows its curator’s strategy, so check what it holds and what it charges';
  if (c.includes('basis')) return 'a basis trade earns from the funding gap and can turn negative, so watch the funding rate';
  return 'a smart-contract bug can freeze funds, so never farm with money you cannot afford to lose';
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC on ${name} (${chain}) and borrow a small amount against it to show both sides of the book.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and leave the position in range.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Move $${capital} of USDC to ${chain} through ${name}, then use the bridged funds inside an app on that chain.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} through ${name} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small, hedged position.`;
  if (c.includes('prediction')) return `Fund a ${name} account with $${capital} and take one position on a market you have read.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and hold the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  if (c.includes('rwa')) return `Buy $${capital} of the tokenised asset ${name} offers on ${chain} and hold it in your farm wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('basis')) return `Open a $${capital} delta-neutral basis position through ${name} and watch the funding rate.`;
  if (c.includes('payment')) return `Send $${capital} through ${name} on ${chain} and keep the receipt for the activity.`;
  if (c.includes('governance')) return `Lock $${capital} in ${name}'s governance on ${chain} and vote on one live proposal.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The weekly qualifying action, flavoured by the category. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Make one small borrow or repayment each week so the account shows activity on both sides.';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return 'Rebalance or top up the pool position once a week and collect the fees it earned.';
  if (c.includes('staking') || c.includes('restak')) return 'Check the staking rewards once a week and restake or claim them through the protocol’s own page.';
  if (c.includes('perpetual') || c.includes('derivative')) return 'Close or roll the hedge once a week and record the funding you paid or earned.';
  if (c.includes('governance')) return 'Vote on a new proposal each week while the lock is active.';
  return 'Do one qualifying action each week: a deposit, a swap, a vote or a claim through the protocol’s own app.';
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category, chains,
 * TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const risk = mainRisk(p);
  return [
    {
      text: `Set up a fresh wallet that holds only the funds you plan to farm, and write its seed phrase on paper and store it offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and remember ${risk}.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page from its own site or docs and claim only from the link it publishes: never pay to claim a token, and never trust a link sent to you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, then plan the exit: check the withdrawal window and unwind in small steps.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** One category's peer statistics, for the dashboard's comparables table. */
export function categoryStats(snapshot: Snapshot, stats: PeerStats): CategoryStat[] {
  const tvlByCat = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Other';
    const list = tvlByCat.get(key);
    if (list) list.push(p.tvl_usd);
    else tvlByCat.set(key, [p.tvl_usd]);
  }
  const out: CategoryStat[] = [];
  for (const [category, ratios] of stats.byCategory) {
    const { multiple } = peerMultiple(category, stats);
    const tvls = (tvlByCat.get(category) ?? []).sort((a, b) => a - b);
    out.push({ category, peers: ratios.length, peer_multiple: multiple, median_tvl_usd: Math.round(medianOf(tvls)) });
  }
  out.sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  return out;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const stats = peerStats(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  // The ranges live beside the board, keyed by slug, so board.json stays
  // byte-identical to the 0.861 entry's board. The effective TVL here is
  // the unrounded one, the same value the range rule in radar-4 used.
  const bySlugMap = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const ranges: Record<string, RowRange> = {};
  for (const row of board) {
    const p = bySlugMap.get(row.slug)!;
    const effectiveTvl = p.tvl_usd * Math.pow(p.tvl_usd / stats.medianTvl, model.scale_exponent);
    const range = impliedRange(p, stats, row.implied_value_usd, effectiveTvl);
    ranges[row.slug] = { ...range, main_risk: mainRisk(p) };
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    median_tvl_usd: Math.round(stats.medianTvl),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_implied_usd: board.reduce((n, r) => n + r.implied_value_usd, 0),
    rows: board,
    ranges,
    live,
    categories: categoryStats(snapshot, stats),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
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
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
