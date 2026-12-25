// @ts-check
/**
 * This file imports only leaves, because `arm-pr.ts` reads `.agent-org/roles` at import and the work gate loads this file in a copy that carries none.
 * The decision and the act live only here: `close-rows-for-merged-pr.ts` re-exports them rather than copying them.
 */
import { READY_LABEL, CLAIM_LABEL, STARTED_LABEL } from "./claim-labels.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";

/**
 * #754: strips the row's claim labels, and never throws -- it only reports. A label-removal failure must NEVER prevent or roll back a close (the close is the
 * point; a row that closed with a stale label is strictly better than one left open because a label edit failed), and the work gate (#3883) is a tick that
 * must keep going past one refused edit. The caller supplies the two things that differ between callers: `gh` (the close paths' own guarded spawn, or the
 * gate's timed one) and `say` (`console.log` for a close, STDERR for the gate, whose stdout is its orders and nothing else).
 *
 * The result says which of the three happened, because "nothing to strip" and "could not strip" must not read the same to a caller that counts what it did.
 * @param rowNumber the row's number
 * @param labels the row's current labels
 * @param deps
 *   `repo`: the tracker's repository
 *   `logPrefix`: the immediate path logs `CLOSE-ROWS:`, the sweep logs `SWEEP:`, the gate `GATE:` -- callers must stay distinguishable in the log, the same
 *   reason close-rows-sweep.ts's own header gives for never reusing `CLOSE-ROWS:` itself: which path did the work is a fact about the pipeline's health.
 * @param deps.repo the tracker's repository
 * @param deps.gh The caller supplies the two things that differ between callers: `gh` (the close paths' own guarded spawn, or the gate's timed one) and `say` (`console.log` for a close, STDERR for the gate, whose stdout is its orders and nothing else).
 * @param deps.say The caller supplies the two things that differ between callers: `gh` (the close paths' own guarded spawn, or the gate's timed one) and `say` (`console.log` for a close, STDERR for the gate, whose stdout is its orders and nothing else).
 * @param deps.logPrefix `logPrefix`: the immediate path logs `CLOSE-ROWS:`, the sweep logs `SWEEP:`, the gate `GATE:` -- callers must stay distinguishable in the log, the same reason close-rows-sweep.ts's own header gives for never reusing `CLOSE-ROWS:` itself: which path did the work is a fact about the pipeline's health.
 * @returns
 */
export function stripClaimLabelsVia(rowNumber: number, labels: string[], { repo, gh, say, logPrefix = "CLOSE-ROWS" }: { repo: string; gh: (commandArguments: string[]) => unknown; say: (line: string) => void; logPrefix?: string; }): "nothing" | "stripped" | "failed" {
  const toStrip = labelsToStrip(labels);
  if (toStrip.length === 0) return "nothing";
  return stripRowLabels({ rowNumber, repo, toStrip, gh, say, logPrefix });
}

type StripRow = {
  rowNumber: number;
  repo: string;
  toStrip: string[];
  gh: (commandArguments: string[]) => unknown;
  say: (line: string) => void;
  logPrefix: string;
};

function stripRowLabels(row: StripRow): "stripped" | "failed" {
  try {
    rows().removeLabelsFromRow({ repo: row.repo, number: row.rowNumber, labels: row.toStrip, run: (commandArguments) => String(row.gh(commandArguments)) });
    return reportStripped(row);
  } catch (error) {
    row.say(`${row.logPrefix}: #${row.rowNumber} closed but COULD NOT STRIP ${row.toStrip.join(", ")} -- `
      + `${Error.isError(error) ? error.message : error}`);
    return "failed";
  }
}

function reportStripped(row: StripRow): "stripped" {
  row.say(`${row.logPrefix}: #${row.rowNumber} stripped ${row.toStrip.join(", ")}.`);
  return "stripped";
}

/**
 * #754: which of a row's CURRENT labels a merge-driven close must strip, IN THE SAME ACT as the close --
 * `ready` (it is no longer pickable), `in-progress`/`started` and any `session:*` (the claim is over), so
 * `audit`'s recurring DEBRIS finding -- *"a closed row still carries a pickable/claimed label"* -- stops
 * being PRODUCED by this path rather than being cleared by hand each hour.
 *
 * `answer:<session>` IS DELIBERATELY NEVER IN IT EITHER, AND IT IS THE OPPOSITE REASON (#2202). `was-ready`
 * is kept because it is a record; `answer:*` is kept because it is a LIVE DEBT -- the only machine-readable
 * "a named session still owes an answer here". Stripping it on close would erase the question in the same
 * act that ends the wake, so the row would read as answered when it was merely closed; that is the exact
 * silence this row (#2202) exists to end. The gate's closed-row read (`readClosedAnswerRows`) keeps waking
 * the session, and the session clears the label by answering. The price, stated: a closed row can wear a
 * live `answer:` label, and that is what it MEANS now, not debris -- `audit`'s DEBRIS finding is about
 * claim labels, which are on this list.
 *
 * `was-ready` is DELIBERATELY NEVER in this list. It is a record of what the row WAS, not a claim on it
 * (#703 still carries it correctly, and this must not change that) -- the same distinction
 * `declineRemoveLabels` in `row-claim.ts` draws for the identical label on a different path.
 *
 * Safe on a row missing any of these: the caller strips only what `currentLabels` actually contains, and
 * `gh issue edit --remove-label` is itself a harmless no-op on a label a row does not carry.
 *
 * @returns
 */
export function labelsToStrip(currentLabels: string[]): string[] {
  return currentLabels.filter((label) => label === READY_LABEL || label === CLAIM_LABEL
    || label === STARTED_LABEL || label.startsWith(SESSION_PREFIX));
}
