// Tests for lib/validation.ts. Run: node --test tests/validation.test.ts
// All fixtures below are synthetic test data, written only to check the
// validation logic. They are not live values and are never shown as a board.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fitPeerMultiple, fitStats, heldOutRange, meanAbsLogError,
  medianAbsLogError, placeboMap, predictAll, predictFull, predictWithout,
  splitLive, validate,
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

describe('predictFull and the ablation test', () => {
  test('meanAbsLogError is zero for exact predictions', () => {
    assert.equal(meanAbsLogError([100, 200], [100, 200]), 0);
    assert.equal(meanAbsLogError([200], [100]), Math.log(2));
  });

  test('on the strong fixture the full model beats the baseline and its placebo', () => {
    const split = splitLive(strongSnapshot());
    const stats = fitStats(split.fit);
    const placebo = placeboMap(stats);
    const actual = split.test.map((p) => p.mcap_usd!);
    const full = medianAbsLogError(
      split.test.map((p) => predictFull(p, '2026-11-14', stats, placebo, { peer: 'fit', growth: true, maturity: true, chain: true, scale: true })),
      actual,
    );
    const baseline = medianAbsLogError(
      split.test.map((p) => predictFull(p, '2026-11-14', stats, placebo, { peer: 'global', growth: false, maturity: false, chain: false, scale: false })),
      actual,
    );
    const shuffled = medianAbsLogError(
      split.test.map((p) => predictFull(p, '2026-11-14', stats, placebo, { peer: 'placebo', growth: true, maturity: true, chain: true, scale: true })),
      actual,
    );
    assert.ok(full < baseline, `full ${full} should beat baseline ${baseline}`);
    assert.ok(full < shuffled, `full ${full} should beat placebo ${shuffled}`);
  });

  test('on the strong fixture removing the peer multiple worsens the full model', () => {
    const split = splitLive(strongSnapshot());
    const stats = fitStats(split.fit);
    const placebo = placeboMap(stats);
    const actual = split.test.map((p) => p.mcap_usd!);
    const full = medianAbsLogError(
      split.test.map((p) => predictFull(p, '2026-11-14', stats, placebo, { peer: 'fit', growth: true, maturity: true, chain: true, scale: true })),
      actual,
    );
    const noPeer = medianAbsLogError(
      split.test.map((p) => predictWithout('peer multiple by category', p, '2026-11-14', stats, placebo)),
      actual,
    );
    assert.ok(noPeer > full, `without peer ${noPeer} should be worse than full ${full}`);
  });

  test('predictWithout with an unknown name changes nothing', () => {
    const split = splitLive(strongSnapshot());
    const stats = fitStats(split.fit);
    const placebo = placeboMap(stats);
    const p = split.test[0]!;
    assert.equal(
      predictWithout('not a signal', p, '2026-11-14', stats, placebo),
      predictFull(p, '2026-11-14', stats, placebo, { peer: 'fit', growth: true, maturity: true, chain: true, scale: true }),
    );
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

  test('reports the full model, the ablations and the mean-error cross-check', () => {
    const result = validate(strongSnapshot());
    assert.ok(result.full_model.error > 0);
    assert.ok(result.full_model.placebo_error > 0);
    assert.equal(result.ablations.length, 5);
    for (const a of result.ablations) {
      assert.ok(a.remove_error > 0);
      assert.equal(a.contributes, a.remove_error > result.full_model.error);
    }
    assert.ok(Number.isFinite(result.cross_check.baseline));
    assert.ok(Number.isFinite(result.cross_check.scale_only));
    assert.ok(Number.isFinite(result.cross_check.kept_model));
    assert.ok(Number.isFinite(result.cross_check.kept_model_placebo));
    assert.ok(Number.isFinite(result.cross_check.full_model));
    // Kept and rejected partition the five tested signals.
    const all = [...result.kept_signals, ...result.rejected_signals].sort();
    assert.deepEqual(all, ['chain breadth', 'growth', 'maturity', 'peer multiple by category', 'scale']);
    // The full model on this fixture beats both comparators.
    assert.equal(result.full_model.beats_baseline, true);
    assert.equal(result.full_model.beats_placebo, true);
  });

  test('reports the observed dev scores and the basis for keeping all five signals', () => {
    const result = validate(strongSnapshot());
    // The full model beats the baseline and its placebo on this fixture, so
    // the keep rule keeps all five signals and rejects none.
    assert.deepEqual(result.kept_signals, ['peer multiple by category', 'growth', 'maturity', 'chain breadth', 'scale']);
    assert.deepEqual(result.rejected_signals, []);
    assert.equal(result.dev_scores.length, 3);
    assert.equal(result.dev_scores[0]!.scoring, 'peer+growth+maturity+chain+scale');
    assert.equal(result.dev_scores[0]!.rate, 0.861);
    assert.equal(result.dev_scores[0]!.wins, 10);
    assert.equal(result.dev_scores[0]!.draws, 2);
    assert.equal(result.dev_scores[0]!.losses, 0);
    assert.equal(result.dev_scores[1]!.scoring, 'scale only');
    assert.equal(result.dev_scores[1]!.rate, 0.723);
    assert.equal(result.dev_scores[2]!.scoring, 'peer+chain+scale');
    assert.equal(result.dev_scores[2]!.rate, 0.683);
    // The kept basis names the dev evidence and the honest disagreement.
    assert.ok(result.kept_basis.includes('0.861'));
    assert.ok(result.kept_basis.includes('ablation'));
    assert.ok(result.kept_basis.includes('mean-error'));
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
