# Token Radar — pre-token protocols ranked by implied value

An entry for make.fun's **token-radar-01** bounty ("Build the best token
launch radar", $1,325). It reads a sealed DefiLlama snapshot of 758
protocols (as of 2026-11-14), ranks the pre-token ones by an implied
value, and hands in a static dashboard a reader can search, filter, sort
and open protocol by protocol.

## What it does

`main.ts` (Node 22+, standard library only, no install) reads
`/input/snapshot.json`, scores every protocol with the model in
`lib/model.ts`, writes the ranked board to `/output/board.json`, the
dashboard's data to `/output/data.js`, copies `dashboard/` and
`screenshots/` to `/output`, and writes `/output/dossier.json` with the
vendored make.fun library in `vendor/makefun-board.ts`.

## The model (radar-2)

Implied value is what a token would be worth if it launched at the
valuation the market already gives comparable live-token protocols,
applied to the protocol's own TVL — peer multiples, not a hardcoded
list of names. In one line:

```
implied = round(effective_tvl x peer_multiple x growth_mult x maturity x chain_mult)
```

- **Peer multiple**: the trimmed median of mcap/TVL among live-token
  protocols in the same category, shrunk toward the global trimmed
  median by peer count — `(n x category median + 8 x global median) /
  (n + 8)`, capped at [0.05, 2.0]. Categories with fewer than 3 live
  peers use the global median outright.
- **Scale**: TVL is log-diminishing — `tvl x (tvl / median_TVL) ^ -0.08`
  — so sheer size cannot dominate the ranking.
- **Growth**: 7-day TVL change winsorized to [-40%, +80%], weighted
  0.35; a missing change counts as 0 and costs a small 0.97 penalty.
- **Maturity**: `0.75 + 0.25 x min(age, 1095) / 1095`; an unknown age
  counts as 365 days. Age matters, never dominates.
- **Chain breadth**: `1 + 0.02 x min(chains - 1, 5)`, capped at 1.10.
- **Confidence** (10–95) starts at 55 and moves with the evidence:
  +15 with 10+ live peers, +10 with a year or more of history, +10
  with a reported 7-day change, −15 with fewer than 3 peers, −10 with
  an unknown age.

The board covers all 40 watchlist protocols (TVL ≥ $50M, no token on
record) plus the strongest pre-token protocols below the floor by TVL,
200 rows in all. Live-token protocols are set aside with their market
caps and mcap/TVL ratios shown as the comparables. Every row carries a
6-step farm plan derived from its category, chains, TVL and age, with
costs, times and the main risk for its category — including a step that
says never to pay to claim a token and to claim only from a link the
protocol itself publishes.

Implied value is this entry's own claim, not a prediction of whether
or when a token launches, and "records no token" is not "has no token".
Nothing here is investment advice.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

Then open `out/dashboard/index.html`. The dashboard is static (no
network, no framework): search, category and chain filters, sorting by
rank / implied value / TVL / 7-day change / confidence, a detail view
per protocol (`#detail=<slug>`), a preset filtered view
(`#filter=category:<name>`), a model sandbox that recomputes implied
values from each row's stored components, and a live-token view with
category peer multiples.

## Tests

```sh
node --test tests/model.test.ts
```

The tests use synthetic fixtures only, to check the scoring rules
(trimmed median, peer shrinkage, growth winsorization, confidence,
board order and farm steps). They do not use live data and their values
are never shown as a board.

## Limits

The snapshot is sealed as of 2026-11-14, so the board is a read of that
date, not live prices. A protocol that launched a token after that date
still appears pre-token here. Implied value is a valuation multiple,
not a forecast, and the farm steps are generic per category, not
checked against each protocol's current contracts.
