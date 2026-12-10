// Tests for lib/model.ts (radar-4). Run: node --test tests/model.test.ts
// All fixtures below are synthetic test data, written only to check the
// scoring rules. They are not live values and are never shown as a board.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boardIssue, buildBoard, impliedValue, parseSnapshot, peerMultiple,
  peerStats, peerQuartiles, quantileSorted, trimmedMedian,
} from '../lib/model.ts';
import type { Snapshot, SnapshotProtocol } from '../lib/model.ts';

function protocol(over: Partial<SnapshotProtocol> & { slug: string }): SnapshotProtocol {
  return {
    name: over.slug, category: 'Lending', chains: ['Ethereum'],
    tvl_usd: 100_000_000, change_7d: 10, mcap_usd: null,
    listed_at: '2024-01-01', gecko_id: null, symbol: null, ...over,
  };
}

function live(slug: string, tvl: number, mcap: number): SnapshotProtocol {
  return protocol({ slug, name: slug, tvl_usd: tvl, mcap_usd: mcap, gecko_id: slug, symbol: 'TKN' });
}

function snapshot(): Snapshot {
  const protocols: SnapshotProtocol[] = [
    live('live-a', 100_000_000, 20_000_000),
    live('live-b', 100_000_000, 30_000_000),
    live('live-c', 100_000_000, 40_000_000),
    protocol({ slug: 'early-a', tvl_usd: 200_000_000, change_7d: 200 }),
    protocol({ slug: 'early-b', tvl_usd: 100_000_000, change_7d: null }),
    protocol({ slug: 'early-c', tvl_usd: 50_000_000, listed_at: null }),
  ];
  for (let i = 0; i < 105; i++) {
    protocols.push(protocol({ slug: `early-${i}`, tvl_usd: 10_000_000 + i * 100_000 }));
  }
  return { as_of: '2026-11-14', source: 'test', floor_usd: 50_000_000, protocols, watchlist: ['early-a', 'early-b', 'early-c'] };
}

describe('trimmedMedian and quantileSorted', () => {
  test('median of a short list', () => {
    assert.equal(trimmedMedian([1, 2, 3, 4, 5]), 3);
    assert.equal(trimmedMedian([1, 2, 3, 4]), 2.5);
    assert.equal(trimmedMedian([]), 0);
  });

  test('trims the top and bottom 10% once n reaches 10', () => {
    assert.equal(trimmedMedian([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]), 5.5);
  });

  test('quartiles interpolate', () => {
    assert.equal(quantileSorted([0, 10, 20, 30], 0.25), 7.5);
    assert.equal(quantileSorted([0, 10, 20, 30], 0.75), 22.5);
    assert.equal(quantileSorted([], 0.5), 0);
  });
});

describe('peerMultiple (a scoring input)', () => {
  test('shrinks the category median toward the global median', () => {
    const stats = peerStats(snapshot());
    const { multiple, peers } = peerMultiple('Lending', stats);
    assert.equal(peers, 3);
    // Category median 0.3, global median 0.3, so the shrunk value is 0.3.
    assert.equal(multiple, 0.3);
  });

  test('a category with fewer than 3 peers uses the global median', () => {
    const stats = peerStats(snapshot());
    assert.equal(peerMultiple('Yield', stats).multiple, stats.globalMedian);
  });

  test('quartiles fall back to the global ratios with fewer than 3 peers', () => {
    const stats = peerStats(snapshot());
    const q = peerQuartiles('Yield', stats);
    assert.equal(q.peers, 0);
    assert.ok(q.q25 <= stats.globalMedian && stats.globalMedian <= q.q75);
  });
});

describe('impliedValue (radar-4)', () => {
  test('implied value is effective TVL times the peer multiple times the chain multiplier', () => {
    const stats = peerStats(snapshot());
    const p = protocol({ slug: 'x', tvl_usd: 100_000_000 });
    const { implied, breakdown } = impliedValue(p, '2026-11-14', stats);
    // Global median of the live ratios 0.2, 0.3, 0.4 is 0.3, and the
    // category multiple is 0.3 too; one chain means the chain multiplier is 1.
    assert.equal(breakdown.global_median, 0.3);
    assert.equal(breakdown.peer_multiple, 0.3);
    assert.equal(breakdown.chain_multiplier, 1);
    assert.equal(implied, Math.round(breakdown.effective_tvl_usd * breakdown.peer_multiple * breakdown.chain_multiplier));
    // The fixture's median rankable TVL is below 100M, so this protocol's
    // scale multiplier is below 1 and its implied value below 30M.
    assert.ok(breakdown.scale_multiplier < 1);
    assert.ok(implied < 30_000_000);
  });

  test('scale diminishes a TVL above the median', () => {
    const stats = peerStats(snapshot());
    const p = protocol({ slug: 'x', tvl_usd: 200_000_000 });
    const { implied, breakdown } = impliedValue(p, '2026-11-14', stats);
    assert.ok(breakdown.scale_multiplier < 1);
    assert.ok(implied < 60_000_000);
    assert.ok(implied > 30_000_000);
  });

  test('the range contains the point value and comes from the peer quartiles', () => {
    const stats = peerStats(snapshot());
    const p = protocol({ slug: 'x', tvl_usd: 100_000_000 });
    const { implied, low, high, breakdown } = impliedValue(p, '2026-11-14', stats);
    assert.ok(low <= implied && implied <= high);
    assert.equal(low, Math.round(breakdown.effective_tvl_usd * Math.min(breakdown.peer_q25, breakdown.global_median)));
    assert.equal(high, Math.round(breakdown.effective_tvl_usd * Math.max(breakdown.peer_q75, breakdown.global_median)));
  });

  test('growth and maturity do not move the value', () => {
    const stats = peerStats(snapshot());
    const base = impliedValue(protocol({ slug: 'x', change_7d: 0, listed_at: '2026-01-01', chains: ['Ethereum'] }), '2026-11-14', stats);
    const varied = impliedValue(protocol({ slug: 'x', change_7d: 80, listed_at: '2020-01-01', chains: ['Ethereum'] }), '2026-11-14', stats);
    assert.equal(varied.implied, base.implied);
  });

  test('chain breadth moves the value: six chains pay 10% more than one', () => {
    const stats = peerStats(snapshot());
    const one = impliedValue(protocol({ slug: 'x', chains: ['Ethereum'] }), '2026-11-14', stats);
    const six = impliedValue(protocol({ slug: 'x', chains: ['Ethereum', 'Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon'] }), '2026-11-14', stats);
    assert.equal(six.breakdown.chain_multiplier, 1.1);
    assert.ok(Math.abs(six.implied / one.implied - 1.1) < 0.01);
  });
});

describe('buildBoard', () => {
  test('ranks by implied value, covers the watchlist, and gives 6 farm steps and a risk flag', () => {
    const board = buildBoard(snapshot());
    assert.ok(board.length >= 100);
    assert.deepEqual(board.map((r) => r.rank), board.map((_, i) => i + 1));
    for (let i = 1; i < board.length; i++) {
      assert.ok(board[i]!.implied_value_usd <= board[i - 1]!.implied_value_usd);
    }
    assert.ok(board.some((r) => r.slug === 'early-a'));
    for (const row of board) {
      assert.equal(row.farm_steps.length, 6);
      for (const step of row.farm_steps) assert.ok(step.length >= 20 && step.length <= 600);
      assert.ok(row.main_risk.length > 0);
      assert.ok(row.implied_low_usd <= row.implied_value_usd && row.implied_value_usd <= row.implied_high_usd);
    }
    assert.equal(boardIssue(board, snapshot()), null);
  });

  test('boardIssue names a missing watchlist slug', () => {
    const board = buildBoard(snapshot());
    const issue = boardIssue(board.filter((r) => r.slug !== 'early-a'), snapshot());
    assert.ok(issue !== null && issue.includes('early-a'));
  });

  test('boardIssue refuses a range low above the implied value', () => {
    const board = buildBoard(snapshot());
    const bad = board.map((r) => ({ ...r }));
    bad[0] = { ...bad[0]!, implied_low_usd: bad[0]!.implied_value_usd + 1 };
    const issue = boardIssue(bad, snapshot());
    assert.ok(issue !== null && issue.includes('range low'));
  });
});

describe('parseSnapshot', () => {
  test('refuses text that is not JSON', () => {
    assert.throws(() => parseSnapshot('not json'), /not JSON/);
  });

  test('refuses a document with no as_of date', () => {
    assert.throws(() => parseSnapshot('{"source":"x","floor_usd":1,"protocols":[],"watchlist":[]}'), /as_of/);
  });
});
