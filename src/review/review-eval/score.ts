/**
 * The agreement of a run with the blind verdicts, and the report that prints it.
 *
 * A RUN THAT GIVES NO VERDICT IS A DISAGREEMENT, NEVER A SKIP: an `unread` pull request (a read that failed) and a reply with no parseable verdict both count against the
 * agreement, because a harness that dropped what it could not read would pass on the pull requests it did read.
 */
import type { Result } from "./evaluate.types.ts";
import type { ReportRun, Requirement, Score } from "./score.types.ts";
import { idOf } from "./sets.ts";

/**
 * The report, one line per pull request and then the agreement.
 * @param results the pull requests' results, one line each
 * @param scored the agreement, as {@link score} gives it
 * @param run the requirement asked, if any, and the reviewer's model and effort, which the report names
 */
export function report(results: readonly Result[], scored: Score, run: ReportRun): string {
  const { require, model, effort } = run;
  const lines = results.map((r) => `${r.agreed ? "AGREE   " : "DISAGREE"} ${idOf(r.pr).padEnd(22)} blind: ${r.pr.label.padEnd(13)} reviewer: ${(r.got ?? "(none)").padEnd(13)} ${r.note}`);
  const need = require === null ? "" : `, required ${require.need}/${require.of} with every not-convinced agreeing`;
  return [`row-review eval (${model}, effort ${effort})`, ...lines,
    `agreement ${scored.agreed}/${scored.total} (not convinced ${scored.negatives.agreed}/${scored.negatives.total})${need}`,
    scored.pass === null ? "no requirement asked" : (scored.pass ? "PASS" : "FAIL")].join("\n") + "\n";
}

/**
 * The agreement, and whether it clears `require`. THE REQUIREMENT HAS TWO PARTS, and the second is not optional: at least `need` agreements AND every pull request labelled
 * `not convinced` agreed, because the row's reason for being is the reviewer that approves what it should refuse (Done-when 1: "including all 5"). `pass` is `null` when no
 * requirement was asked for.
 * @param results the pull requests' results
 * @param require the requirement asked, or `null` when none was
 */
export function score(results: readonly Result[], require: Requirement | null): Score {
  const negatives = results.filter((result) => result.pr.label === "not convinced");
  const agreed = results.filter((result) => result.agreed).length;
  const negativesAgreed = negatives.filter((result) => result.agreed).length;
  const pass = require === null ? null : results.length === require.of && agreed >= require.need && negativesAgreed === negatives.length;
  return { agreed, total: results.length, negatives: { agreed: negativesAgreed, total: negatives.length }, pass };
}
