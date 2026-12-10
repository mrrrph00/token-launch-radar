// Tests for lib/ledger.ts and lib/integrity.ts. Run: node --test tests/ledger.test.ts
// All fixtures below are synthetic test data, written only to check the
// ledger and integrity rules. They are not live values and are never shown
// as a board.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, buildRadar } from '../lib/model.ts';
import { buildLedger, ledgerIssue } from '../lib/ledger.ts';
import { checkIntegrity } from '../lib/integrity.ts';
import type { Snapshot, SnapshotProtocol } from '../lib/model.ts';

function protocol(over: Partial<SnapshotProtocol> & { slug: string }): SnapshotProtocol {
  return {
    name: over.slug, category: 'Lending', chains: ['Ethereum'],
    tvl_usd: 100_000_000, change_7d: 0, mcap_usd: null,
    listed_at: '2024-01-01', gecko_id: null, symbol: null, ...over,
  };
}

function live(slug: string, category: string | null = 'Lending'): SnapshotProtocol {
  return protocol({ slug, name: slug, category, mcap_usd: 50_000_000, gecko_id: slug, symbol: 'TKN' });
}

/** A small synthetic snapshot touching every ledger group. */
function snapshot(): Snapshot {
  const protocols: SnapshotProtocol[] = [
    protocol({ slug: 'watch-one', tvl_usd: 80_000_000 }),
    protocol({ slug: 'watch-two', tvl_usd: 60_000_000 }),
    live('live-one'),
    live('live-cex', 'CEX'),
    protocol({ slug: 'cex-one', category: 'CEX' }),
    protocol({ slug: 'versioned-one', name: 'Versioned One V2' }),
    protocol({ slug: 'wrapped-one', name: 'Wrapped Ether' }),
    protocol({ slug: 'staked-one', category: 'Liquid Staking' }),
    protocol({ slug: 'small-one', tvl_usd: 10_000_000 }),
    protocol({ slug: 'big-off-list', tvl_usd: 90_000_000 }),
  ];
  // 200 early protocols, all above small-one's TVL, so the board's 198 early
  // slots fill without it and small-one stays below the floor, unranked.
  for (let i = 0; i < 200; i++) {
    protocols.push(protocol({ slug: `early-${i}`, tvl_usd: 20_000_000 - i * 10_000 }));
  }
  return { as_of: '2026-11-14', source: 'test', floor_usd: 50_000_000, protocols, watchlist: ['watch-one', 'watch-two'] };
}

describe('buildLedger', () => {
  test('the groups sum to the snapshot and every slug appears exactly once', () => {
    const snap = snapshot();
    const boardSlugs = new Set(['watch-one', 'watch-two']);
    const ledger = buildLedger(snap, boardSlugs);
    assert.equal(ledger.total, snap.protocols.length);
    assert.equal(ledger.groups.reduce((n, g) => n + g.count, 0), snap.protocols.length);
    const all = ledger.groups.flatMap((g) => g.slugs);
    assert.equal(new Set(all).size, all.length);
    assert.deepEqual(new Set(all), new Set(snap.protocols.map((p) => p.slug)));
    assert.equal(ledgerIssue(ledger, snap), null);
  });

  test('each protocol lands in the group its reason names', () => {
    const snap = snapshot();
    const ledger = buildLedger(snap, new Set(['watch-one', 'watch-two']));
    const bySlug = new Map<string, string>();
    for (const g of ledger.groups) for (const s of g.slugs) bySlug.set(s, g.reason);
    assert.ok(bySlug.get('watch-one')!.startsWith('On the board'));
    assert.ok(bySlug.get('live-one')!.startsWith('Records a token'));
    assert.ok(bySlug.get('live-cex')!.startsWith('Records a token'));
    assert.ok(bySlug.get('cex-one')!.startsWith('A centralised exchange'));
    assert.ok(bySlug.get('versioned-one')!.startsWith('Its name ends in a version marker'));
    assert.ok(bySlug.get('wrapped-one')!.startsWith('A wrapped'));
    assert.ok(bySlug.get('staked-one')!.startsWith('A wrapped'));
    assert.ok(bySlug.get('small-one')!.startsWith('Pre-token and below'));
    assert.ok(bySlug.get('big-off-list')!.startsWith('Pre-token and at or above'));
  });

  test('ledgerIssue names a ledger that drops a protocol', () => {
    const snap = snapshot();
    const ledger = buildLedger(snap, new Set(['watch-one', 'watch-two']));
    // Swap one slug for a made-up one: the counts still sum, but the
    // dropped protocol is never accounted for.
    ledger.groups[0]!.slugs[0] = 'not-a-real-slug';
    const issue = ledgerIssue(ledger, snap);
    assert.ok(issue !== null && issue.includes('never accounts for'));
  });

  test('ledgerIssue names a ledger whose groups do not sum to the snapshot', () => {
    const snap = snapshot();
    const ledger = buildLedger(snap, new Set(['watch-one', 'watch-two']));
    ledger.groups[0]!.slugs = ledger.groups[0]!.slugs.slice(1);
    ledger.groups[0]!.count = ledger.groups[0]!.slugs.length;
    const issue = ledgerIssue(ledger, snap);
    assert.ok(issue !== null && issue.includes('sums to'));
  });
});

describe('checkIntegrity', () => {
  function valid(): { board: ReturnType<typeof buildBoard>; ranges: ReturnType<typeof buildRadar>['radar']['ranges']; snap: Snapshot; ledger: ReturnType<typeof buildLedger> } {
    const snap = snapshot();
    const { board, radar } = buildRadar(snap);
    const ledger = buildLedger(snap, new Set(board.map((r) => r.slug)));
    return { board, ranges: radar.ranges, snap, ledger };
  }

  test('a valid build has no integrity problems', () => {
    const { board, ranges, snap, ledger } = valid();
    const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
    assert.deepEqual(checkIntegrity({ board, ranges, snapshot: snap, ledger, totalImpliedUsd: total }), []);
  });

  test('a wrong total is named', () => {
    const { board, ranges, snap, ledger } = valid();
    const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
    const problems = checkIntegrity({ board, ranges, snapshot: snap, ledger, totalImpliedUsd: total + 1 });
    assert.ok(problems.some((p) => p.includes('board total')));
  });

  test('a duplicate slug is named', () => {
    const { board, ranges, snap, ledger } = valid();
    const dup = [...board, { ...board[0]! }];
    const total = dup.reduce((n, r) => n + r.implied_value_usd, 0);
    const problems = checkIntegrity({ board: dup, ranges, snapshot: snap, ledger, totalImpliedUsd: total });
    assert.ok(problems.some((p) => p.includes('twice')));
  });

  test('a placeholder farm step is named', () => {
    const { board, ranges, snap, ledger } = valid();
    const bad = board.map((r) => ({ ...r }));
    bad[0] = { ...bad[0]!, farm_steps: ['TODO: write the farm steps for this protocol, which is long enough to pass the gate'] };
    const total = bad.reduce((n, r) => n + r.implied_value_usd, 0);
    const problems = checkIntegrity({ board: bad, ranges, snapshot: snap, ledger, totalImpliedUsd: total });
    assert.ok(problems.some((p) => p.includes('placeholder farm step')));
  });

  test('a missing watchlist slug is named', () => {
    const { board, ranges, snap, ledger } = valid();
    const short = board.filter((r) => r.slug !== 'watch-one');
    const total = short.reduce((n, r) => n + r.implied_value_usd, 0);
    const problems = checkIntegrity({ board: short, ranges, snapshot: snap, ledger, totalImpliedUsd: total });
    assert.ok(problems.some((p) => p.includes('watch-one')));
  });

  test('a board row with no implied range is named', () => {
    const { board, snap, ledger } = valid();
    const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
    const problems = checkIntegrity({ board, ranges: {}, snapshot: snap, ledger, totalImpliedUsd: total });
    assert.ok(problems.some((p) => p.includes('has no implied range')));
  });
});
