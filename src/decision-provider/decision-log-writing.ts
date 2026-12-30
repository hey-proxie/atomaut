/** The lines written to the decision log: what was asked, and what came of it. `decision-log-reading.ts` reads them back. */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Diagnostic, LoggedCall, OutcomeCall, WriteIfAskedCall } from "../decisions/decision-provider.types.ts";
import { printDiagnostic } from "../routes/triage-provider.ts";
import { OUTCOME_ASKED } from "./decision-log-reading.ts";
import type { DecisionUse } from "./decision-uses.ts";

/**
 * The decision log sits beside the wake ledger, the way the digest does.
 *
 * @param ledgerPath the path of the wake ledger
 */
export const decisionLogPathFrom = (ledgerPath: string): string => join(dirname(ledgerPath), "decisions");

/**
 * A request line is written when the provider is asked, not folded into one line at outcome time, because a person's keep or removal can be recorded days later in another
 * process, and a decision that never got an outcome would then leave nothing. The log keeps the state's field names and never its values.
 *
 * @param seams the decision, the state it was made from, the caller's dependencies and the time
 * @param seams.decision the decision the line records
 * @param seams.state the state the provider was asked about
 * @param seams.dependencies the caller's dependencies, whose `id` the line names
 * @param seams.at the time the line is stamped with
 */
const logged = ({ decision, state, dependencies, at }: LoggedCall) => ({
  use: decision.use,
  ...(dependencies.id !== undefined && { id: dependencies.id }),
  fields: Object.keys(state),
  questions: Object.keys(decision.answers),
  answers: decision.answers,
  via: decision.via,
  fellBack: decision.fellBack,
  ...(decision.reason !== undefined && { reason: decision.reason }),
  outcome: OUTCOME_ASKED,
  at,
});

/**
 * The decision's log line, when the provider was actually asked and a log path was given: a key that
 * cannot be read asked nobody, so there is nothing to log; every other outcome went out as a request.
 *
 * @param seams the decision, the state it was made from and the caller's dependencies
 * @param seams.decision the decision that was made
 * @param seams.state the state the provider was asked about
 * @param seams.dependencies the caller's dependencies, whose `logPath` the line goes to
 * @param seams.now the clock the line is stamped with
 * @param seams.diagnostic where a write failure is said
 * @param seams.asked whether the provider was actually asked
 */
export function writeIfAsked({ decision, state, dependencies, now, diagnostic, asked }: WriteIfAskedCall): void {
  if (asked && dependencies.logPath !== undefined) writeLine(dependencies.logPath, logged({ decision, state, dependencies, at: now() }), diagnostic);
}

/**
 * Appends `line` to the log at `path`. The error names the path, and a log that cannot be written must not take the decision with it, so the diagnostic says only that.
 *
 * @param path the log file to append to
 * @param line the entry to write, as one JSON line
 * @param diagnostic where a failure to write is said
 */
function writeLine(path: string, line: object, diagnostic: Diagnostic): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(line)}\n`);
  } catch {
    diagnostic("atomaut: decision-provider: the decision log could not be written");
  }
}

/**
 * RECORD WHAT CAME OF A DECISION. `id` is the one `decide` was given in `deps.id`; the outcome is a short label the caller chooses (`merged`, `reopened`, `wrong-class`), so a
 * floor is tuned from real results. `reason` is why the outcome is not the provider's: a decision that never reached the provider (a switch off, a state too large, a key that
 * could not be read) writes no line of its own, so this is the only line that can say it. Without a `logPath` it records nothing, and it never throws.
 *
 * @param use the routing being recorded
 * @param id the id `decide` was given in `deps.id`
 * @param given the outcome, the deps and the reason
 * @param given.outcome the caller's label for what came of the decision
 * @param given.deps the log path, clock and diagnostic the line is written with
 * @param given.reason why the outcome is not the provider's, when it is not
 */
export function recordOutcome(use: DecisionUse, id: string, { outcome, deps: dependencies, reason }: OutcomeCall): void {
  if (dependencies.logPath === undefined) return;
  writeLine(dependencies.logPath, { use, id, outcome, ...(reason !== undefined && { reason }), at: (dependencies.now ?? Date.now)() }, dependencies.diagnostic ?? printDiagnostic);
}
