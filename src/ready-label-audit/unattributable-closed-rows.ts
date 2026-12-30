/**
 * The check for closed rows whose claimant cannot be recovered, and the verdict each one is printed with.
 */
import { PROVENANCE_REQUIRED_FROM, reportableUnattributable, unattributableClosedRows } from "../claims/claim-provenance.ts";
import type { ClosingPr } from "../claims/claim-provenance.types.ts";
import { attributionFor } from "../claims/claim-provenance/attribution.ts";
import { fetchClosedRowEvents } from "../claims/claim-provenance/closed-row-events.ts";
import { fetchClosingPullRequest } from "../claims/claim-provenance/closing-pull-request.ts";
import { fetchOpenIssues } from "./tracker-walk.ts";
import type { ClosedRowCounts, ClosingPrReader, ProvenanceDependencies, TextWriter, VerdictWriters } from "./unattributable-closed-rows.types.ts";

/**
 * Reports closed rows whose claimant cannot be recovered. The label is removed when a row closes, but the event that applied it stays on the timeline, so a closed row can still name its claimant.
 * Only the gap is reported, not the recovered rows, which would bury it; the count of recovered rows is stated so an empty list is not mistaken for an empty population.
 * A row is unattributable only because the timeline was asked: it is a hand claim, whose label write left no event.
 */
export function reportUnattributableClosedRows() {
  const rows = fetchClosedRowEvents({ openIssues: fetchOpenIssues() });
  const historical = unattributableClosedRows(rows);
  const gated = reportableUnattributable(rows, { since: PROVENANCE_REQUIRED_FROM });
  const notPlanned = unattributableClosedRows(rows, { since: PROVENANCE_REQUIRED_FROM }).length
    - gated.length;
  const recovered = rows.length - historical.length;
  reportClosedRowCounts({ read: rows.length, recovered, historical: historical.length, notPlanned });
  return reportProvenanceOf(gated);
}

/**
 * The stdout line that counts the closed rows read, and the ones the timeline could not attribute.
 * @param given the counts
 * @param given.read how many closed rows were read
 * @param given.recovered how many rows name their claimant from the timeline
 * @param given.historical how many rows carry no claim event at all
 * @param given.notPlanned how many rows closed NOT_PLANNED are left out of the count
 */
function reportClosedRowCounts({ read, recovered, historical, notPlanned }: ClosedRowCounts): void {
  process.stdout.write(`${read} closed row(s) read; ${recovered} name their claimant and the `
    + `window from the timeline, label or no label. ${historical} carry no claim event at all -- `
    + `rows claimed by hand before #673 closed that route, where no record was ever written and none can `
    + `be recovered. ${notPlanned} row(s) closed NOT_PLANNED are not counted: they were never worked, so `
    + `"who worked this" has no answer and its absence is not a defect.\n`);
}

/** What each verdict prints as. Only `undeclared` is a finding. */
const PROVENANCE_MARK = { worker: "ATTRIBUTED", work: "WORK, NOT WORKER", undeclared: "NEEDS A PERSON" };

/**
 * The three verdicts are printed apart, because collapsing them would put work that shipped correctly beside a row whose history cannot be reconstructed. Only `undeclared` is a finding.
 * Its writers are injected so a test can prove this function emits the right sentence, not only that a helper returns it.
 * @param gated the rows that need a verdict
 * @param deps the writers and the closing-pull-request reader, injected by a test
 * @param deps.closingPrFor reads a row's closing pull request, from the network by default
 * @param deps.out writes the per-row lines
 * @param deps.stderr writes the remedy summary
 */
function reportProvenanceOf(gated: ReturnType<typeof reportableUnattributable>, { closingPrFor = fetchClosingPullRequest,
  out = (text) => process.stdout.write(text), stderr = (text) => process.stderr.write(text) }: ProvenanceDependencies = {}): number {
  const verdicts = provenanceVerdicts(gated, closingPrFor);
  printVerdicts(verdicts, out);
  return reportVerdictFindings(verdicts, { out, stderr });
}

/**
 * One line per verdict, printed under its mark.
 * @param verdicts the rows with their verdicts
 * @param out writes the per-row lines
 */
function printVerdicts(verdicts: ProvenanceVerdict[], out: TextWriter): void {
  for (const { number, title, closedAt, verdict, line } of verdicts) {
    out(`${PROVENANCE_MARK[verdict]}  #${number} "${title}" -- closed ${closedAt}, ${line}\n`);
  }
}

/**
 * The closing line when no row is a finding, or else the remedy summary on `stderr`.
 * @param verdicts the rows with their verdicts
 * @param given the writers
 * @param given.out writes the closing line
 * @param given.stderr writes the remedy summary
 * @returns the number of findings
 */
function reportVerdictFindings(verdicts: ProvenanceVerdict[], { out, stderr }: VerdictWriters): number {
  const undeclared = provenanceFindings(verdicts);
  if (undeclared.length === 0) {
    out(`OK  every row closed since ${PROVENANCE_REQUIRED_FROM} that was actually `
      + `worked names its claimant or the pull request that declared it\n`);
    return 0;
  }
  stderr(provenanceRemedySummary(verdicts));
  return undeclared.length;
}

/**
 * Every reportable row with its verdict. It is pure given `closingPrFor`, so the finding count can be tested without the network.
 * The closing pull request is kept, not only the verdict read off it, because the two `undeclared` sub-cases need different remedies.
 * @param gated the rows that need a verdict
 * @param closingPrFor reads a row's closing pull request
 */
function provenanceVerdicts(gated: ReturnType<typeof reportableUnattributable>, closingPrFor: ClosingPrReader) {
  return gated.map(({ number, title, closedAt }) => {
    const closingPr = closingPrFor(number);
    return { number, title, closedAt, closingPr, ...attributionFor(closingPr) };
  });
}

type ProvenanceVerdict = ReturnType<typeof provenanceVerdicts>[number];

/**
 * The paragraph the provenance check exits with, giving one followable command per `undeclared` sub-case.
 * The verdict is read from the pull request's labels, which only the pull request's own label write changes, so the remedy labels the pull request and not the row.
 * A guard message must be followable: following the refusal has to fix what it refused.
 * @param verdicts the rows with their verdicts
 * @returns the paragraph to print
 */
function provenanceRemedySummary(verdicts: ReturnType<typeof provenanceVerdicts>): string {
  const undeclared = verdicts.filter((v) => v.verdict === "undeclared");
  const remedies = undeclared.flatMap((verdict) => labelRemedyOf(verdict));
  const unrecoverable = undeclared.filter((v) => labellablePr(v.closingPr) === null);
  const parts = [`\n${undeclared.length} row(s) closed since ${PROVENANCE_REQUIRED_FROM} cannot name `
    + `their worker. A branch name identifies the WORK, never the worker.\n`];
  if (remedies.length > 0) parts.push(...labelRemedySection(remedies));
  if (unrecoverable.length > 0) parts.push(unrecoverableSection(unrecoverable));
  return parts.join("");
}

/**
 * The command that labels the closing pull request of one row, when that pull request can carry the label.
 * @param verdict the row with its verdict
 * @returns the command line, as a list of one, or an empty list when there is no such pull request
 */
function labelRemedyOf(verdict: ProvenanceVerdict): string[] {
  const pr = labellablePr(verdict.closingPr);
  return pr === null ? [] : [`    #${verdict.number}:  gh pr edit ${pr.number} --add-label session:<who ran it>\n`];
}

/**
 * The paragraph that introduces the label remedies, followed by each of them.
 * @param remedies the command lines
 */
function labelRemedySection(remedies: string[]): string[] {
  return [`\n  ${remedies.length} closed by a merged pull request carrying no session label. This `
    + `verdict is read off the PULL REQUEST's labels, so labelling the pull request -- and nothing `
    + `done to the row -- is what the next audit will read:\n`, ...remedies];
}

/**
 * The paragraph for the rows that no merged pull request declares, and so nothing can label.
 * @param unrecoverable the `undeclared` rows with no labellable pull request
 */
function unrecoverableSection(unrecoverable: ProvenanceVerdict[]): string {
  return `\n  ${unrecoverable.length} closed with no merged pull request declaring them at all, so `
    + `there is nothing to label and no command recovers this: ${unrecoverable.map((v) => `#${v.number}`).join(", ")} `
    + `need somebody who knows who did the work to record it on the row.\n`;
}

/**
 * The closing pull request that could carry the label this check reads, or `null` when there is none.
 * This is a second reading of `attributionFor`'s first clause, kept on purpose: its verdict spells both `undeclared` sub-cases with one word, and the repair differs between them. A test runs the two over the same fixtures so they cannot drift.
 * @param pr the closing pull request, when one was read
 */
function labellablePr(pr: ClosingPr | null) {
  return pr && pr.merged ? pr : null;
}

/**
 * The rows the provenance check returns as its finding: `undeclared` only. It is its own function, so the count the audit exits with is the count a test reads.
 * @param verdicts the rows with their verdicts
 * @returns the numbers of the rows that are findings
 */
function provenanceFindings(verdicts: ProvenanceVerdict[]): number[] {
  return verdicts.filter((v) => v.verdict === "undeclared").map((v) => v.number);
}
