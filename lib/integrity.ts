// Automated integrity checks (radar-3): run on every build, in main.ts.
// Each check names the problem it found; an empty list means the build
// passed. Placeholder text is any farm step or name carrying a word that
// means the value was never written: TODO, TBD, lorem, XXX or placeholder.
import { boardIssue } from './model.ts';
import { ledgerIssue } from './ledger.ts';
import type { BoardRow, RowRange, Snapshot } from './model.ts';
import type { Ledger } from './ledger.ts';

const PLACEHOLDER = /TODO|TBD|lorem|XXX|placeholder/i;

/** Every integrity problem in a build, or an empty list. */
export function checkIntegrity(args: {
  board: BoardRow[];
  ranges: Record<string, RowRange>;
  snapshot: Snapshot;
  ledger: Ledger;
  totalImpliedUsd: number;
}): string[] {
  const { board, ranges, snapshot, ledger, totalImpliedUsd } = args;
  const problems: string[] = [];
  const gateIssue = boardIssue(board, snapshot);
  if (gateIssue !== null) problems.push(gateIssue);
  const sum = board.reduce((n, r) => n + r.implied_value_usd, 0);
  if (sum !== totalImpliedUsd) {
    problems.push(`the board total is $${totalImpliedUsd} but its rows sum to $${sum}`);
  }
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) problems.push(`the board lists ${r.slug} twice`);
    slugs.add(r.slug);
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) problems.push(`row ${i + 1} carries rank ${board[i]!.rank}`);
  }
  for (const r of board) {
    if (!r.name || r.name.trim().length === 0) problems.push(`${r.slug} has an empty name`);
    if (PLACEHOLDER.test(r.name)) problems.push(`${r.slug} has a placeholder name: ${r.name}`);
    const range = ranges[r.slug];
    if (range === undefined) {
      problems.push(`${r.slug} has no implied range`);
      continue;
    }
    if (!range.main_risk || range.main_risk.trim().length === 0) problems.push(`${r.slug} has no main risk flag`);
    if (PLACEHOLDER.test(range.main_risk)) problems.push(`${r.slug} has a placeholder risk flag`);
    for (const step of r.farm_steps) {
      if (PLACEHOLDER.test(step)) problems.push(`${r.slug} has a placeholder farm step: ${step.slice(0, 60)}`);
      if (step.trim().length === 0) problems.push(`${r.slug} has an empty farm step`);
    }
    if (range.low_usd > r.implied_value_usd) {
      problems.push(`${r.slug} has an implied range low above its implied value`);
    }
    if (range.high_usd < r.implied_value_usd) {
      problems.push(`${r.slug} has an implied range high below its implied value`);
    }
  }
  const ledgerProblem = ledgerIssue(ledger, snapshot);
  if (ledgerProblem !== null) problems.push(ledgerProblem);
  const snapshotSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  if (snapshotSlugs.size !== snapshot.protocols.length) {
    problems.push(`the snapshot lists ${snapshot.protocols.length - snapshotSlugs.size} duplicate slug(s)`);
  }
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) problems.push(`the board misses watchlist slug ${slug}`);
  }
  return problems;
}
