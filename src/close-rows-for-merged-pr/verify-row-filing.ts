import { rows } from "../plugins/rows.ts";
import { fileLeftoverVerifyRow, fileVerifyRow } from "../verify-row.ts";
import type { BuildRow, DeclinedItem, VerifyEffects, VerifyOutcome } from "../verify-row.types.ts";
import { gh } from "./code-host-call.ts";
import { prName } from "./row-names.ts";

type VerifyRowContext = { prNumber: string; mergedAt: string; leftover?: { number: number; reason: string; }; };

type VerifyRowDeps = { read: (n: number) => BuildRow | null; effects: VerifyEffects; say: (line: string) => void; };

/**
 * Files the verify row of every row this run closed, or found closed by this merge, and returns the rows whose verify row could not be filed, so the exit says so: a lost verify row is a build the epic never learns the reading of.
 * A row that cannot be read is named `NOT CHECKED` and does not fail the job, because most rows name no reading and a read hiccup must not turn every merge red. The job is idempotent, so its re-run files what failed.
 * @param closed the rows this run closed
 * @param ctx the pull request's reference and merge instant, and `leftover`, the row a `Closes: none` named as its own (agent-org#750): its verify row carries what the reason left
 * @param ctx.prNumber the pull request as its repository names it
 * @param ctx.mergedAt when the pull request merged
 * @param ctx.leftover the row a `Closes: none` named as its own, when there is one
 * @param ctx.leftover.number that row's number
 * @param ctx.leftover.reason the reason the `Closes: none` gave
 * @param deps how the rows are read, the verify effects, and where each line is said
 * @param deps.read reads one closed row as a build row, `null` when it cannot be read
 * @param deps.effects the platform acts that file a verify row
 * @param deps.say prints each line the verify rows produce
 * @returns the rows whose verify row could not be filed
 */
export function fileVerifyRowsFor(closed: number[], ctx: { prNumber: string; mergedAt: string; leftover?: { number: number; reason: string; }; }, deps: { read: (n: number) => BuildRow | null; effects: VerifyEffects; say: (line: string) => void; }): number[] {
  const lost: number[] = [];
  for (const rowNumber of closed) {
    const outcome = verifyRowOutcomeOf(rowNumber, ctx, deps);
    if (outcome !== null && outcome.kind === "failed") lost.push(rowNumber);
  }
  return lost;
}

function verifyRowOutcomeOf(rowNumber: number, ctx: VerifyRowContext, deps: VerifyRowDeps): VerifyOutcome | null {
  const build = deps.read(rowNumber);
  if (build === null) return notCheckedRow(rowNumber, deps.say);
  const outcome = fileBuildRow({ build, rowNumber, ctx, effects: deps.effects });
  const line = verifyOutcomeLine(rowNumber, outcome);
  if (line !== null) deps.say(line);
  return outcome;
}

function notCheckedRow(rowNumber: number, say: (line: string) => void): null {
  say(`VERIFY-ROW: #${rowNumber} NOT CHECKED -- the row could not be read, so whether it names a live reading is unknown.`);
  return null;
}

function fileBuildRow({ build, rowNumber, ctx, effects }: { build: BuildRow; rowNumber: number; ctx: VerifyRowContext; effects: VerifyEffects; }): VerifyOutcome {
  const pr = prName(ctx.prNumber);
  if (ctx.leftover?.number === rowNumber) return fileLeftoverVerifyRow(build, { pr, mergedAt: ctx.mergedAt, reason: ctx.leftover.reason }, effects);
  return fileVerifyRow(build, { pr, mergedAt: ctx.mergedAt }, effects);
}

/**
 * The line each outcome prints. `none` prints nothing for a row with no live reading AND no item a verify row declined (most rows), and says why when it declined one.
 * A "none filed" is a statement the close makes, never a silence. A link that failed is named beside the row it was filed.
 * @param rowNumber the build row the line is about
 * @param outcome what filing its verify row came to
 * @returns the line to print, or `null` when there is nothing to say
 */
export function verifyOutcomeLine(rowNumber: number, outcome: VerifyOutcome): string | null {
  if (outcome.kind === "none") return outcome.declined?.length ? `VERIFY-ROW: #${rowNumber} NONE FILED --${declinedClause(outcome.declined)}` : null;
  if (outcome.kind === "already") return `VERIFY-ROW: #${rowNumber} already has verify row #${outcome.number} -- none filed.`;
  if (outcome.kind === "failed") return `VERIFY-ROW: #${rowNumber} NOT FILED -- ${outcome.reason}.`;
  const problems = outcome.problems.length > 0 ? ` BUT ${outcome.problems.join("; ")}` : "";
  return `VERIFY-ROW: #${rowNumber} verify row #${outcome.number} FILED (${outcome.plan.notBefore === null ? "no Not-before" : `Not-before ${outcome.plan.notBefore}`})${problems}.${declinedClause(outcome.declined)}`;
}

/**
 * The clause that names what a verify row did NOT take and why (a seat's act and another row's outcome are not a reading), so a close that filed none says it plainly.
 * @param declined the items a verify row declined, if any
 * @returns the clause, or an empty string when nothing was declined
 */
function declinedClause(declined: DeclinedItem[] | undefined): string {
  if (!declined?.length) return "";
  const named = declined.map((item) => `"${item.text}" (${item.kind === "seat-act" ? "a seat's act" : "another row's outcome"}: \`${item.evidence}\`)`);
  return ` Not taken: ${named.join("; ")} -- no engineer can finish it, so it is not a verify row's.`;
}

/**
 * Reads one closed row as a build row: title, Done-when body, labels, milestone and the epic above it. `null` when it cannot be read, because "could not read" is not "no reading".
 * @param rowNumber the closed row's number
 * @param repo the repository the row is in
 */
export function liveReadBuildRow(rowNumber: number, repo: string): BuildRow | null {
  try {
    return rows().buildRowOf({ repo, number: rowNumber, run: gh });
  } catch (cause) {
    console.log(`VERIFY-ROW: could not read #${rowNumber} -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}
