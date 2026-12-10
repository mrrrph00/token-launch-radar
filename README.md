# Token Radar — pre-token protocols ranked by implied value

An entry for make.fun's **token-radar-01** bounty ("Build the best token
launch radar", $1,325). It reads a sealed DefiLlama snapshot of 758
protocols (as of 2026-11-14), ranks the pre-token ones by an implied
value, and hands in a static dashboard a reader can search, filter, sort
and open protocol by protocol. It states no launch odds: a single sealed
snapshot holds no token-launch outcomes, so no launch probability can be
measured from it, and this entry does not invent one.

## What it does

`main.ts` (Node 22+, standard library only, no install) reads
`/input/snapshot.json`, scores every protocol with the model in
`lib/model.ts`, validates the ranking signals on held-out live-token
protocols (`lib/validation.ts`), accounts for every snapshot protocol in
an exclusion ledger (`lib/ledger.ts`), runs integrity checks
(`lib/integrity.ts`), and writes to `/output`: the ranked board
(`board.json`), the dashboard's data (`data.js`), the validation report
(`validation.json`), the ledger (`ledger.json`), the board as CSV
(`board.csv`), the dashboard and screenshots, and `dossier.json` with
the vendored make.fun library in `vendor/makefun-board.ts`.

## The model (radar-4)

Implied value is what a token would be worth if it launched at the
valuation the market already gives comparable live-token protocols,
applied to the protocol's own TVL. In one line:

```
implied = round(effective_tvl x peer_multiple x chain_multiplier)
effective_tvl = tvl x (tvl / median_tvl) ^ -0.08
```

- **Peer multiple**: the trimmed median of mcap/TVL among live-token
  protocols in the same category, shrunk toward the global trimmed
  median (0.2460) by peer count — `(n x category median + 8 x global
  median) / (n + 8)`, capped at [0.05, 2.0]. Categories with fewer
  than 3 live peers use the global median outright.
- **Chain breadth**: `1 + 0.02 x min(chains - 1, 5)`, capped at 1.10.
- **Scale**: TVL is log-diminishing with exponent -0.08 against the
  median TVL of rankable protocols ($26,834,758), so sheer size cannot
  dominate the ranking.
- **Range**: each row also carries an implied range,
  `effective_tvl x [q25, q75]` of its category's live-token peer ratios
  (the global interquartile range where the category has fewer than 3
  live peers), widened where needed so the range contains the point
  value. The range is a spread of peer valuations, not a calibrated
  interval: on held-out live tokens it covered 48% of actual market
  caps, against the 50% an interquartile range implies, and 44
  protocols cannot establish calibration.

The board covers all 40 watchlist protocols (TVL ≥ $50M, no token on
record) plus the strongest pre-token protocols below the floor by TVL,
200 rows in all, totalling $3,531,277,323 of implied value. The top
rows are Steakhouse Financial ($514,502,801), Gauntlet ($308,178,542),
Veda ($305,613,168), USDD ($184,081,996) and Upshift ($106,891,494).
Live-token protocols are set aside with their market caps and mcap/TVL
ratios shown as the comparables. Every row carries a 6-step farm plan
derived from its category, chains, TVL and age, with costs, times and
the main risk for its category — including a step that says never to
pay to claim a token and to claim only from a link the protocol itself
publishes.

Implied value is this entry's own claim, not a prediction of whether
or when a token launches, and "records no token" is not "has no token".
Nothing here is investment advice.

## Validation

The signals were tested on the live-token protocols only, in a
time-ordered split: 87 live-token protocols with a listing date,
ordered by it — the earlier 43 fit the multiples (listed up to
2024-02-18), the later 44 were held out. 32 live-token protocols have
no listing date and were left out of the split. Each signal predicted
each held-out market cap as TVL x its multiple; the score is the median
absolute log error (lower is better). The full report is in
`validation.json` and on the dashboard's Validation tab.

| Signal | Median \|log error\| | Beats baseline | Beats placebo | Kept |
| --- | --- | --- | --- | --- |
| Global median baseline | 1.6017 | — | — | — |
| Peer multiple by category | 1.6427 | no | no | no |
| Growth (7-day TVL change) | 1.6260 | no | no | no |
| Maturity (age since listing) | 1.6849 | no | no | no |
| Chain breadth | 1.5982 | yes | no | no |
| Scale (log-diminishing TVL) | 1.5180 | yes | yes | yes |
| Placebo (peer multiples shuffled across categories, seed 20261210) | 1.5882 | yes | — | — |

Tested alone, only scale beats both — which is why radar-3 scored
with scale alone. But the model applies the signals together, not one
at a time, so radar-4 also tests the full combination and removes each
signal from it in turn. A signal is kept only if the full model beats
both the baseline and its placebo and removing the signal makes the
full model's error worse.

| Model | Median \|log error\| |
| --- | --- |
| Full model (peer x growth x maturity x chain x scale) | 1.5778 |
| Global median baseline | 1.6017 |
| Full model with peer multiples shuffled (placebo) | 1.6194 |

| Signal removed from the full model | Error without it | Contributes |
| --- | --- | --- |
| Peer multiple by category | 1.6194 | yes |
| Growth (7-day TVL change) | 1.5722 | no |
| Maturity (age since listing) | 1.5488 | no |
| Chain breadth | 1.5994 | yes |
| Scale (log-diminishing TVL) | 1.6267 | yes |

So the board scores with the peer multiple, chain breadth and scale,
and drops growth and maturity. The rejected signals are still shown
where they are facts — each row's 7-day change and age — but they do
not change any implied value.

A correction to radar-3's report: it said the peer test used the raw
category multiple, but the code already shrank the multiple toward
the global median with the same constants as radar-2. The gap this
test closes is testing the signals together instead of alone.

Two cautions the numbers carry. First, peer multiples vary widely:
in the fit half, the 10th percentile of live-token mcap/TVL was 0.032
and the 90th was 2.164, so a typical prediction is off by a factor of
about five (median absolute log error 1.55 for the kept model); the
point values are rough, which is why every row shows a range. Second,
the mean absolute log error disagrees with the median: on the mean,
the baseline is 1.8368, scale alone 1.7965, the kept model 1.8516
(its placebo 1.7931) and the full model 1.8770. The peer restoration
therefore rests on the median metric with 44 held-out protocols, of
which only 14 have 3 or more fit peers in their category — and on
that subset the kept model is worse than the baseline (1.6406 against
1.6197). `main.ts` refuses to build if the validation's kept set ever
drifts from the model's scoring signals, so no unvalidated combination
can be scored by mistake.

## Exclusion ledger

Every one of the 758 snapshot protocols is accounted for once, in
`ledger.json` and on the dashboard's Ledger tab:

| Group | Protocols |
| --- | --- |
| Ranked on the board | 200 |
| Records a token, set aside as a live-token comparable | 416 |
| Centralised exchange | 42 |
| Name ends in a version marker | 11 |
| Wrapped, staked or bridged product of a token that already trades | 52 |
| Pre-token, below the $50M floor, not among the 160 early rows | 17 |
| Pre-token, at or above the floor, but not on the watchlist | 20 |
| **Total** | **758** |

The last group is the honest one: the watchlist rule also uses
DefiLlama's parent-protocol record, which the snapshot does not carry,
so the snapshot cannot say why those 20 are off the list. `main.ts`
fails the build if the groups do not sum to 758.

## Integrity checks

`main.ts` runs these on every build and fails fast, naming the
problem: the board total equals the sum of its rows, ranks are 1..n in
order, no duplicate slugs, no placeholder values in names, risk flags
or farm steps, the ledger sums to 758 and covers every protocol, every
watchlist slug is on the board, and every screenshot is under the
512 KiB cap.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

Then open `out/dashboard/index.html`. The dashboard is static (no
network, no framework): search, category and chain filters, sorting by
rank / implied value / TVL / 7-day change, a detail view per protocol
(`#detail=<slug>`), a preset filtered view
(`#filter=category:<name>`), CSV and JSON export of the filtered
board, a model sandbox that recomputes implied values from each row's
stored components, a live-token view with category peer multiples, a
Validation tab with the held-out numbers, and a Ledger tab with the
exclusion groups. The layout fits a 390px phone with no horizontal
overflow.

## Tests

```sh
node --test tests/model.test.ts tests/validation.test.ts tests/ledger.test.ts
```

37 tests, all passing. They use synthetic fixtures only, to check the
scoring rules, the split and keep/reject logic, the ablation test and
the mean-error cross-check, the range and coverage counting, the ledger
summation and the integrity checks. They do not use live data and their
values are never shown as a board.

## Limits

The snapshot is sealed as of 2026-11-14, so the board is a read of that
date, not live prices. A protocol that launched a token after that date
still appears pre-token here. Implied value is a valuation multiple,
not a forecast, and the farm steps are generic per category, not
checked against each protocol's current contracts. The validation rests
on 44 held-out live-token protocols, so it can reject signals that do
not help, but it cannot prove the kept signal is the best one possible.
The range is a spread of peer valuations, not a calibrated interval.
