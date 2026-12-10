// Tests for lib/validation.ts. Run: node --test tests/validation.test.ts
// All fixtures below are synthetic test data, written only to check the
// validation logic. They are not live values and are never shown as a board.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fitPeerMultiple, fitStats, heldOutRange, medianAbsLogError, placeboMap,
  predictAll, splitLive, validate,
} from '../lib/validation.ts';
import type { Snapshot, SnapshotProtocol } from '../lib/model.ts';

function liveP(slug: string, category: string, listedAt: string | null, tvl: number, ratio: number): SnapshotProtocol {
  return {
    slug, name: slug, category, chains: ['Ethereum'], tvl_usd: tvl,
    change_7d: 0, mcap_usd: Math.round(tvl * ratio), listed_at: listedAt,
    gecko_id: slug, symbol: 'TKN',
  };
}

/** A synthetic snapshot where the category signal is strong: Alpha protocols
 *  sit near a 0.8 multiple, Beta near 0.2 and Gamma near 0.45, in both
 *  halves. 24 protocols listed in 2023 (the fit half) and 24 in 2024. */
function strongSnapshot(): Snapshot {
  const protocols: SnapshotProtocol[] = [];
  const cats: [string, number][] = [['Alpha', 0.8], ['Beta', 0.2], ['Gamma', 0.45]];
  for (const [cat, base] of cats) {
    for (let i = 0; i < 8; i++) {
      protocols.push(liveP(`fit-${cat}-${i}`, cat, `2023-01-${String(i + 1).padStart(2, '0')}`, 100_000_000, base - 0.05 + i * 0.014));
    }
  }
  for (const [cat, base] of cats) {
    for (let i = 0; i < 8; i++) {
      protocols.push(liveP(`test-${cat}-${i}`, cat, `2024-01-${String(i + 1).padStart(2, '0')}`, 100_000_000, base - 0.04 + i * 0.012));
    }
  }
  protocols.push(liveP('nodate', 'Alpha', null, 100_000_000, 0.8));
  return { as_of: '2026-11-14', source: 'test', floor_usd: 50_000_000, protocols, watchlist: [] };
}

describe('splitLive', () => {
  test('earlier half fits, later half tests, undated protocols are excluded', () => {
    const split = splitLive(strongSnapshot());
    assert.equal(split.fit.length, 24);
    assert.equal(split.test.length, 24);
    assert.equal(split.excluded_no_listed_at_n, 1);
    assert.equal(split.cutoff_listed_at, '2023-01-08');
    for (const p of split.fit) assert.ok(p.listed_at! <= split.cutoff_listed_at);
    for (const p of split.test) assert.ok(p.listed_at! > split.cutoff_listed_at);
  });
});

describe('medianAbsLogError', () => {
  test('exact predictions score zero and a doubling scores ln 2', () => {
    assert.equal(medianAbsLogError([100, 200], [100, 200]), 0);
    assert.equal(medianAbsLogError([200], [100]), Math.log(2));
    assert.equal(medianAbsLogError([50, 200], [100, 100]), Math.log(2));
  });
});

describe('predictAll and placeboMap', () => {
  test('the placebo shuffle is deterministic for its fixed seed', () => {
    const stats = fitStats(splitLive(strongSnapshot()).fit);
    const first = placeboMap(stats);
    const second = placeboMap(stats);
    assert.deepEqual([...first.entries()], [...second.entries()]);
  });

  test('the placebo keeps the same multiples but assigns at least one to the wrong category', () => {
    const stats = fitStats(splitLive(strongSnapshot()).fit);
    const shuffled = placeboMap(stats);
    const own = [...stats.byCategory.keys()].sort().map((c) => fitPeerMultiple(c, stats));
    const shuffledValues = [...shuffled.values()].sort((a, b) => a - b);
    assert.deepEqual(shuffledValues, [...own].sort((a, b) => a - b));
    const moved = [...shuffled.entries()].some(([cat, mult]) => mult !== fitPeerMultiple(cat, stats));
    assert.ok(moved, 'at least one category should receive another category’s multiple');
  });

  test('on the strong fixture the peer signal beats the baseline and the placebo', () => {
    const split = splitLive(strongSnapshot());
    const stats = fitStats(split.fit);
    const placebo = placeboMap(stats);
    const actual = split.test.map((p) => p.mcap_usd!);
    const byKey = new Map<string, number[]>();
    for (const p of split.test) {
      for (const [key, value] of Object.entries(predictAll(p, '2026-11-14', stats, placebo))) {
        const list = byKey.get(key);
        if (list) list.push(value);
        else byKey.set(key, [value]);
      }
    }
    const peer = medianAbsLogError(byKey.get('peer')!, actual);
    const baseline = medianAbsLogError(byKey.get('baseline')!, actual);
    const shuffled = medianAbsLogError(byKey.get('placebo')!, actual);
    assert.ok(peer < baseline, `peer ${peer} should beat baseline ${baseline}`);
    assert.ok(peer < shuffled, `peer ${peer} should beat placebo ${shuffled}`);
  });
});

describe('validate', () => {
  test('keeps the peer signal on the strong fixture and reports the split', () => {
    const result = validate(strongSnapshot());
    assert.ok(result.kept_signals.includes('peer multiple by category'));
    assert.equal(result.split.fit_n, 24);
    assert.equal(result.split.test_n, 24);
    assert.equal(result.split.excluded_no_listed_at_n, 1);
    assert.ok(result.baseline_error > 0 && result.placebo_error > 0);
    assert.ok(result.coverage.test_n === 24 && result.coverage.in_range >= 0 && result.coverage.in_range <= 24);
    assert.equal(result.coverage.calibrated, false);
  });

  test('the held-out range contains a protocol valued at its own category ratio', () => {
    const split = splitLive(strongSnapshot());
    const stats = fitStats(split.fit);
    const p = split.test[0]!;
    const { low, high } = heldOutRange(p, stats);
    assert.ok(low <= p.mcap_usd! && p.mcap_usd! <= high);
    assert.ok(low > 0 && high >= low);
  });
});
