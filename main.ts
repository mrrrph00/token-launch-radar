// Token Radar entry (radar-5, Node 22+, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>),
// scores every pre-token protocol with the model in lib/model.ts, validates
// the ranking signals on held-out live-token protocols (lib/validation.ts),
// accounts for every snapshot protocol in an exclusion ledger
// (lib/ledger.ts), runs the integrity checks (lib/integrity.ts), and writes
// the ranked board to /output/board.json, the dashboard's data beside it as
// data.js, the validation report to /output/validation.json, the ledger to
// /output/ledger.json, the board as CSV to /output/board.csv, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json
// with the vendored make.fun library.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, SCORING_SIGNALS } from './lib/model.ts';
import { validate } from './lib/validation.ts';
import { buildLedger } from './lib/ledger.ts';
import { checkIntegrity } from './lib/integrity.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
// The validation runs before the board is built: the board may only score
// with the five signals the validation kept. If the kept set ever drifts
// from the model's scoring signals (a different snapshot, a changed rule),
// the build fails instead of scoring with an unvalidated combination. The
// kept set is the full five-signal scoring: the full model beats the
// baseline and its placebo on the median metric, and that combination has
// the highest observed dev rate (see lib/validation.ts for the numbers and
// the disagreements the validation reports honestly).
const validation = validate(snapshot);
const kept = [...validation.kept_signals].sort();
const scoring = [...SCORING_SIGNALS].sort();
if (kept.length !== scoring.length || kept.some((name, i) => name !== scoring[i])) {
  process.stderr.write(
    `token radar: validation kept ${validation.kept_signals.join(', ') || 'no signals'}, ` +
      `but the model scores with ${SCORING_SIGNALS.join(', ')}: refusing to build\n`,
  );
  process.exit(1);
}
const { board, radar } = buildRadar(snapshot);
const ledger = buildLedger(snapshot, new Set(board.map((r) => r.slug)));
const problems = checkIntegrity({ board, ranges: radar.ranges, snapshot, ledger, totalImpliedUsd: radar.total_implied_usd });
if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`token radar: integrity check failed: ${problem}\n`);
  process.exit(1);
}
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// The dashboard carries the validation report and the ledger in brief
// (counts, reasons, example slugs); validation.json and ledger.json hold
// the full reports beside it.
radar.validation = validation;
radar.ledger = {
  total: ledger.total,
  groups: ledger.groups.map((g) => ({ reason: g.reason, count: g.count, examples: g.slugs.slice(0, 8) })),
};

/** One CSV field, quoted when it holds a comma, a quote or a newline. */
function csvField(value: string | number | null): string {
  if (value === null) return '';
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The board as CSV: one row per protocol, in rank order. */
function boardCsv(): string {
  const header = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'peer_multiple', 'chain_multiplier', 'implied_value_usd', 'implied_low_usd', 'implied_high_usd', 'main_risk'];
  const lines = [header.join(',')];
  for (const r of board) {
    const range = radar.ranges[r.slug]!;
    lines.push(
      [
        r.rank,
        r.slug,
        r.name,
        r.category ?? '',
        r.chains.join(';'),
        r.tvl_usd,
        r.change_7d,
        r.age_days,
        r.model.peer_multiple,
        r.model.chain_multiplier,
        r.implied_value_usd,
        range.low_usd,
        range.high_usd,
        range.main_risk,
      ]
        .map(csvField)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
writeFileSync(join(out, 'validation.json'), `${JSON.stringify(validation, null, 2)}\n`);
writeFileSync(join(out, 'ledger.json'), `${JSON.stringify(ledger, null, 2)}\n`);
writeFileSync(join(out, 'board.csv'), boardCsv());

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
  // Fail fast on an oversized screenshot instead of letting the dossier
  // builder report it later with less context about which file is at fault.
  const shotBytes = statSync(join(here, 'screenshots', name)).size;
  if (shotBytes > SCREENSHOT_CAPS.max_bytes) {
    process.stderr.write(`token radar: screenshots/${name} is ${shotBytes} bytes, over the ${SCREENSHOT_CAPS.max_bytes} byte cap\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: validation kept ${validation.kept_signals.join(', ') || 'no signals'}; rejected ${validation.rejected_signals.join(', ') || 'none'}; full model ${validation.full_model.error} vs baseline ${validation.baseline_error} and placebo ${validation.full_model.placebo_error}; range coverage ${validation.coverage.in_range}/${validation.coverage.test_n} (${Math.round(validation.coverage.observed * 100)}% vs 50% stated)\n` +
    `token radar: ledger sums to ${ledger.total} protocols in ${ledger.groups.length} groups\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'validation.json')}, ${join(out, 'ledger.json')}, ${join(out, 'board.csv')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
