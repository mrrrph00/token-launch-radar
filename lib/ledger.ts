// The exclusion ledger (radar-3): every protocol in the snapshot, accounted for.
//
// The board ranks 200 of the snapshot's protocols. The other 558 are not
// missing: each one falls in exactly one group below, in this precedence
// order, and the groups sum to the snapshot's protocol count. A protocol
// the watchlist leaves out for a reason the snapshot cannot show (the
// watchlist rule also uses DefiLlama's parent-protocol record, which the
// snapshot does not carry) is listed under that honest reason, not guessed
// into another group.
import { isPreToken, isRankable } from './model.ts';
import type { Snapshot, SnapshotProtocol } from './model.ts';

/** One ledger group: its reason, its count, and every slug in it. */
export interface LedgerGroup {
  reason: string;
  count: number;
  slugs: string[];
}

/** The whole ledger: the snapshot's protocol count and its groups. */
export interface Ledger {
  total: number;
  as_of: string;
  groups: LedgerGroup[];
}

/** DefiLlama's version-marker rule, as in lib/model.ts. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking in the name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The exchanges whose name at the start of a protocol's name marks it as their product. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The categories the watchlist rule treats as a wrapped, staked or bridged product. */
const WRAP_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** The ledger group a protocol falls in, given the board's slugs. */
export function ledgerGroupOf(p: SnapshotProtocol, boardSlugs: Set<string>, snapshot: Snapshot): string {
  if (boardSlugs.has(p.slug)) return 'ranked';
  if (!isPreToken(p)) return 'live_token';
  if (p.category === 'CEX') return 'cex';
  if (VERSIONED.test(p.name)) return 'versioned';
  if (
    WRAPPED_WORD.test(p.name) ||
    WRAP_CATEGORIES.has(p.category ?? '') ||
    EXCHANGES.some((e) => p.name.startsWith(e))
  ) {
    return 'wrapped_or_staked';
  }
  if (isRankable(p) && p.tvl_usd < snapshot.floor_usd) return 'below_floor_not_ranked';
  return 'above_floor_not_watchlist';
}

/** The human reason each group carries in ledger.json and the dashboard. */
export const LEDGER_REASONS: Record<string, string> = {
  ranked: 'On the board, ranked by implied value.',
  live_token: 'Records a token, so it is set aside as a live-token comparable, not a launch candidate.',
  cex: 'A centralised exchange: its token is an exchange token, not a protocol launch.',
  versioned: 'Its name ends in a version marker, so it reads as one release of another protocol.',
  wrapped_or_staked:
    'A wrapped, staked or bridged product of a token that already trades, by name or category.',
  below_floor_not_ranked:
    'Pre-token and below the $50M watchlist floor, but not among the 160 early rows the board adds by TVL.',
  above_floor_not_watchlist:
    'Pre-token and at or above the floor, but not on the watchlist; the watchlist rule also uses DefiLlama’s parent-protocol record, which the snapshot does not carry, so the snapshot cannot say why it is off the list.',
};

const GROUP_ORDER = [
  'ranked',
  'live_token',
  'cex',
  'versioned',
  'wrapped_or_staked',
  'below_floor_not_ranked',
  'above_floor_not_watchlist',
];

/** Build the ledger for a snapshot and a board. */
export function buildLedger(snapshot: Snapshot, boardSlugs: Set<string>): Ledger {
  const byGroup = new Map<string, string[]>();
  for (const key of GROUP_ORDER) byGroup.set(key, []);
  for (const p of snapshot.protocols) {
    byGroup.get(ledgerGroupOf(p, boardSlugs, snapshot))!.push(p.slug);
  }
  return {
    total: snapshot.protocols.length,
    as_of: snapshot.as_of,
    groups: GROUP_ORDER.map((key) => {
      const slugs = byGroup.get(key)!;
      return { reason: LEDGER_REASONS[key]!, count: slugs.length, slugs };
    }),
  };
}

/** Why a ledger does not account for its snapshot, or null. */
export function ledgerIssue(ledger: Ledger, snapshot: Snapshot): string | null {
  const sum = ledger.groups.reduce((n, g) => n + g.count, 0);
  if (sum !== snapshot.protocols.length) {
    return `the ledger sums to ${sum} protocols, not the snapshot's ${snapshot.protocols.length}`;
  }
  if (ledger.total !== snapshot.protocols.length) {
    return `the ledger total is ${ledger.total}, not the snapshot's ${snapshot.protocols.length}`;
  }
  const seen = new Set<string>();
  for (const g of ledger.groups) {
    if (g.count !== g.slugs.length) return `the ledger group "${g.reason}" counts ${g.count} but lists ${g.slugs.length} slugs`;
    for (const slug of g.slugs) {
      if (seen.has(slug)) return `the ledger lists ${slug} twice`;
      seen.add(slug);
    }
  }
  for (const p of snapshot.protocols) {
    if (!seen.has(p.slug)) return `the ledger never accounts for ${p.slug}`;
  }
  return null;
}
