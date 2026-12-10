// Tests for lib/model.ts (radar-5). Run: node --test tests/model.test.ts
// All fixtures below are synthetic test data, written only to check the
// scoring rules. They are not live values and are never shown as a board.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boardIssue, buildBoard, buildRadar, confidenceFor, impliedRange, impliedValue,
  parseSnapshot, peerMultiple, peerQuartiles, peerStats, quantileSorted,
  trimmedMedian,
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

describe('peerMultiple', () => {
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

describe('confidenceFor', () => {
  test('full evidence scores 90, thin evidence scores 30', () => {
    assert.equal(confidenceFor(12, 400, true), 90);
    assert.equal(confidenceFor(1, null, false), 30);
  });
});

describe('impliedValue (radar-5: the restored five-signal scoring)', () => {
  test('implied value is effective TVL times peer, growth, maturity and chain multipliers', () => {
    const stats = peerStats(snapshot());
    const p = protocol({ slug: 'x', tvl_usd: 100_000_000 });
    const { implied, breakdown } = impliedValue(p, '2026-11-14', stats);
    assert.equal(breakdown.global_median, 0.3);
    assert.equal(breakdown.peer_multiple, 0.3);
    assert.equal(breakdown.chain_multiplier, 1);
    // The breakdown rounds the maturity multiplier to 4 decimals, so the
    // recomputed value only agrees to within rounding (about $800 here).
    const recomputed = breakdown.effective_tvl_usd * breakdown.peer_multiple * breakdown.growth_multiplier *
      breakdown.maturity_multiplier * breakdown.chain_multiplier;
    assert.ok(Math.abs(implied - recomputed) / implied < 0.001);
    // The fixture's median rankable TVL is below 100M, so this protocol's
    // scale multiplier is below 1 and its implied value below 30M.
    assert.ok(breakdown.scale_multiplier < 1);
    assert.ok(implied < 30_000_000);
  });

  test('growth is winsorized to +80%', () => {
    const { breakdown } = impliedValue(protocol({ slug: 'x', change_7d: 200 }), '2026-11-14', peerStats(snapshot()));
    assert.equal(breakdown.growth_pct, 80);
    assert.equal(breakdown.growth_multiplier, 1.28);
  });

  test('missing growth is treated as 0 and penalised by 0.97', () => {
    const { breakdown } = impliedValue(protocol({ slug: 'x', change_7d: null }), '2026-11-14', peerStats(snapshot()));
    assert.equal(breakdown.growth_missing, true);
    assert.equal(breakdown.growth_multiplier, 0.97);
  });

  test('unknown age counts as 365 days', () => {
    const { breakdown } = impliedValue(protocol({ slug: 'x', listed_at: null }), '2026-11-14', peerStats(snapshot()));
    assert.equal(breakdown.age_days, null);
    assert.equal(breakdown.maturity_multiplier, 0.8333);
  });

  test('growth and maturity move the value', () => {
    const stats = peerStats(snapshot());
    const base = impliedValue(protocol({ slug: 'x', change_7d: 0, listed_at: '2026-01-01', chains: ['Ethereum'] }), '2026-11-14', stats);
    const grown = impliedValue(protocol({ slug: 'x', change_7d: 80, listed_at: '2026-01-01', chains: ['Ethereum'] }), '2026-11-14', stats);
    const aged = impliedValue(protocol({ slug: 'x', change_7d: 0, listed_at: '2020-01-01', chains: ['Ethereum'] }), '2026-11-14', stats);
    assert.ok(grown.implied > base.implied);
    assert.ok(aged.implied > base.implied);
  });

  test('chain breadth moves the value: six chains pay 10% more than one', () => {
    const stats = peerStats(snapshot());
    const one = impliedValue(protocol({ slug: 'x', chains: ['Ethereum'] }), '2026-11-14', stats);
    const six = impliedValue(protocol({ slug: 'x', chains: ['Ethereum', 'Solana', 'Base', 'Arbitrum', 'Optimism', 'Polygon'] }), '2026-11-14', stats);
    assert.equal(six.breakdown.chain_multiplier, 1.1);
    assert.ok(Math.abs(six.implied / one.implied - 1.1) < 0.01);
  });
});

describe('impliedRange (kept beside the board)', () => {
  test('the range contains the point value and comes from the peer quartiles', () => {
    const stats = peerStats(snapshot());
    const p = protocol({ slug: 'x', tvl_usd: 100_000_000 });
    const { implied, breakdown } = impliedValue(p, '2026-11-14', stats);
    const range = impliedRange(p, stats, implied, breakdown.effective_tvl_usd);
    assert.ok(range.low_usd <= implied && implied <= range.high_usd);
    assert.equal(range.low_usd, Math.round(breakdown.effective_tvl_usd * Math.min(range.peer_q25, breakdown.global_median)));
    assert.equal(range.high_usd, Math.round(breakdown.effective_tvl_usd * Math.max(range.peer_q75, breakdown.global_median)));
  });

  test('buildRadar gives every board row a range and a risk flag', () => {
    const { board, radar } = buildRadar(snapshot());
    assert.equal(board.length, radar.board_size);
    for (const row of board) {
      const range = radar.ranges[row.slug];
      assert.ok(range !== undefined);
      assert.ok(range.low_usd <= row.implied_value_usd && row.implied_value_usd <= range.high_usd);
      assert.ok(range.main_risk.length > 0);
    }
  });
});

describe('buildBoard', () => {
  test('ranks by implied value, covers the watchlist, and gives 6 farm steps', () => {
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
    }
    assert.equal(boardIssue(board, snapshot()), null);
  });

  test('boardIssue names a missing watchlist slug', () => {
    const board = buildBoard(snapshot());
    const issue = boardIssue(board.filter((r) => r.slug !== 'early-a'), snapshot());
    assert.ok(issue !== null && issue.includes('early-a'));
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
