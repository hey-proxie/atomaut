/**
 * The appendix: every figure the body states, with its source, the evidence for each achievement, and the gate's own result.
 */
import { MILESTONE, outOfRelease, realPageCaptureAge, unclassified, worstVerdict } from "../board/board-data.ts";
import type { BoardData } from "../board/board-data.types.ts";
import type { GateVerdict, RecordedGate } from "../board-data/board-gates.types.ts";
import type { RecordedAchievement } from "../board-data/recorded-entries.types.ts";
import { foundByChairmanLine } from "../decisions/found-by-chairman.ts";
import { present } from "../lib/present.ts";
import { throughputBackground } from "./appendix-background.ts";
import type { GateHeadlineOptions } from "./appendix-sections.types.ts";
import { inBody, longDate } from "./edition-body-sections.ts";

/**
 * The appendix does not filter, because a retired achievement is still a thing the product can do, so the heading carries the total.
 * @param editionFacts the facts the edition is built from
 */
export function appendix(editionFacts: BoardData) {
  const lines = [...APPENDIX_OPENING, ...sourceTable(editionFacts), ""];
  throughputBackground(lines);
  if (editionFacts.achievements.length > 0) {
    lines.push(...evidenceLines(editionFacts.achievements));
  }
  lines.push(generatedNote());
  return lines.join("\n");
}

const APPENDIX_OPENING = [
  "## Appendix: every figure above, and where it came from.",
  "",
  "**No number in this report is estimated.** Where something is not measured it says so, in those "
  + "words. That discipline exists because this project's own record is a catalogue of correct values "
  + "read from the wrong place, and three of them arrived in a single day: a figure quoted from a summary "
  + "note while the real measurement sat on disk, an example number invented for a test that was then "
  + "copied into documentation, and a proposed fix inferred from an error message without checking "
  + "whether the cause it named existed. All three were caught by asking where a number came from, "
  + "never by asking whether it looked right.",
  "",
  "| | | source |",
  "|---|---|---|",
];

/** The line that says when the appendix was generated, and where its data also appears. */
function generatedNote() {
  return `*Generated from the project's issue tracker and version history at `
    + `${new Date().toISOString()}. A daily engineering edition carrying the same figures is published `
    + "alongside this document and shares its data source, so the two cannot disagree.*";
}

/**
 * The evidence for every achievement on the record, with the count that is in the body.
 * @param achievements the achievements on the record
 */
function evidenceLines(achievements: RecordedAchievement[]) {
  const lines = [`### Evidence for every achievement to date: ${achievements.length}.`, "",
    `The ${inBody(achievements).length} listed in section 3 are the most recent; the rest were `
    + "carried in earlier editions and are kept here.", ""];
  for (const achievement of achievements) {
    lines.push(`**${achievement.boardClaim ?? achievement.claim}**`, "", `> ${achievement.evidence}`, "");
  }
  return lines;
}

/**
 * The source table: every figure the body states, with where it came from.
 * Exclusions are printed rather than silent, because a count that quietly drops rows is worse than one that counts the wrong thing.
 * It sits in the appendix rather than the body, because sections one to five are capped in words.
 * @param editionFacts the facts the edition is built from
 */
function sourceTable(editionFacts: BoardData) {
  return [
    ...issueSourceRows(editionFacts),
    ...gitSourceRows(editionFacts),
    foundByChairmanRow(editionFacts),
    conformanceRow(editionFacts),
    fleetRow(editionFacts),
    sourceRow("Version one, planned date", "**none — version one is undefined**",
      "the project's planning documents, all checked; a definition is proposed in section 2 for approval "
      + "(`PLAN.md`, `README.md`, `docs/backlog.md`)"),
  ];
}

/**
 * One row of the source table: what the figure is, its value, and where it came from.
 * @param what the figure's name
 * @param value the figure as the body states it
 * @param source where the figure came from
 */
function sourceRow(what: string, value: string, source: string) {
  return `| ${what} | ${value} | ${source} |`;
}

/**
 * The rows about the release and the issue tracker.
 * @param editionFacts the facts the edition is built from
 */
function issueSourceRows(editionFacts: BoardData) {
  return [
    releaseRow(editionFacts),
    blockerRow(editionFacts),
    openTotalRow(editionFacts),
    sourceRow("Work items closed in this period", String(editionFacts.closed.length), "the project's issue tracker"),
  ];
}

/**
 * @param editionFacts the facts the edition is built from
 */
function releaseRow(editionFacts: Pick<BoardData, "release">) {
  return sourceRow("First public release, planned date", editionFacts.release?.due_on ? longDate(editionFacts.release.due_on) : "no date",
    "the project's issue tracker, on the release milestone; every change of this date is logged against "
    + "it (GitHub milestone `v0.1.0 — first publish`)");
}

/**
 * @param editionFacts the facts the edition is built from
 */
function blockerRow(editionFacts: Pick<BoardData, "open">) {
  return sourceRow("Pieces of work blocking that release",
    String(editionFacts.open.filter((i) => i.milestone?.title === MILESTONE).length),
    "the project's issue tracker (GitHub Issues API)");
}

/**
 * @param editionFacts the facts the edition is built from
 */
function openTotalRow(editionFacts: Pick<BoardData, "open">) {
  return sourceRow("Open work items in total", String(editionFacts.open.length),
    "the project's issue tracker, excluding rows marked as containers rather than work — the daily "
    + "report's own issue is one of these, and counting it would inflate this figure for ever. "
    + reconciliation(editionFacts));
}

/**
 * The rows about merges, unpublished changes and the wrong author.
 * @param editionFacts the facts the edition is built from
 */
function gitSourceRows(editionFacts: Pick<BoardData, "merges" | "since" | "unpushed" | "strays">) {
  return [mergesRow(editionFacts), unpushedRow(editionFacts), strayRow(editionFacts)];
}

/**
 * @param editionFacts the facts the edition is built from
 */
function mergesRow(editionFacts: Pick<BoardData, "merges" | "since">) {
  return sourceRow("Saved changes merged in this period", String(editionFacts.merges.length),
    "the project's own version history, over the stated window — two correct counts over different "
    + `windows read as a disagreement, so the window is named (\`git log main --merges --since=${editionFacts.since}\`)`);
}

/**
 * @param editionFacts the facts the edition is built from
 */
function unpushedRow(editionFacts: Pick<BoardData, "unpushed">) {
  return sourceRow("Unpublished local changes",
    editionFacts.unpushed === null ? "could not be compared" : `${editionFacts.unpushed} change(s)`,
    "compared directly against the published copy, checked rather than assumed "
    + "(`git rev-list --count origin/main..main`)");
}

/**
 * @param editionFacts the facts the edition is built from
 */
function strayRow(editionFacts: Pick<BoardData, "strays" | "since">) {
  return sourceRow("Changes carrying the wrong author", String(editionFacts.strays.length),
    `the project's own version history, over the SAME window as the merge count above (since `
    + `${editionFacts.since}); the cause is diagnosed and the record is kept by decision`);
}

/**
 * @param editionFacts the facts the edition is built from
 */
function foundByChairmanRow(editionFacts: Pick<BoardData, "foundByChairman">) {
  return sourceRow("Rows the chairman found, last seven UTC days", foundByChairmanLine(editionFacts.foundByChairman),
    "the project's issue tracker: rows labelled `found-by-chairman`, counted in the week their opening falls in. The label is applied by hand "
    + "from the chairman's own message or answer, so a row whose origin is not shown is not counted; the target is zero");
}

const NO_GATE_SOURCE = "no result has been recorded. This report does not run these checks itself: they read a library "
  + "of recordings, and a local copy of that library is only as current as its last synchronisation "
  + "— one measured here was 89 hours old and answered cleanly having examined a library that no "
  + "longer existed";

/**
 * @param editionFacts the facts the edition is built from
 */
function conformanceRow(editionFacts: Pick<BoardData, "latestGate" | "gateIsFresh">) {
  const captureAge = editionFacts.latestGate ? realPageCaptureAge(editionFacts.latestGate.output) : null;
  const worst = editionFacts.latestGate ? worstVerdict(editionFacts.latestGate.output) : null;
  return sourceRow("Most recent conformance check result",
    editionFacts.latestGate
      ? gateHeadline(editionFacts.latestGate, worst, { fresh: editionFacts.gateIsFresh })
      : "**not reported**",
    editionFacts.latestGate
      ? gateSource(editionFacts.latestGate, captureAge, worst)
      : NO_GATE_SOURCE);
}

/**
 * @param editionFacts the facts the edition is built from
 */
function fleetRow(editionFacts: Pick<BoardData, "fleetHours">) {
  const isNotInstrumented = editionFacts.fleetHours?.status === "not instrumented";
  return sourceRow("Machine time consumed by the capture fleet",
    isNotInstrumented ? "**not instrumented**" : String(present(editionFacts.fleetHours, "the fleet-hours entry").total),
    isNotInstrumented
      ? "printed rather than estimated. The report refuses a total that cannot name the finished run it "
        + "came from, so no figure appears until one does"
      : `measured from ${editionFacts.fleetHours?.run}`);
}

/** Why the open-items total exceeds the blocker count, in buckets that add up on the page.
 *
 * #290 is the case that forced it: real work, deliberately outside the release, so the total counted it
 * and the blocker figure could not. Neither number was wrong and the page could not say why they differed.
 *
 * EVERY BUCKET IS COUNTED ON ITS OWN TERMS, and `later` is the one that matters. Written first as
 * `length - onRelease - out - none` it made the printed sum a TAUTOLOGY: it added up because it was
 * defined to, so it could never fail, verified nothing, and looked exactly like a check. Counting it
 * independently means the four can genuinely disagree -- and the sentence says so when they do, rather
 * than printing a total that hides it.
 * @param editionFacts the facts the edition is built from
 */
function reconciliation(editionFacts: Pick<BoardData, "open">) {
  const onRelease = editionFacts.open.filter((i) => i.milestone?.title === MILESTONE).length;
  const out = outOfRelease(editionFacts.open).length;
  const none = unclassified(editionFacts.open).length;
  const later = editionFacts.open.filter((i) => i.milestone && i.milestone.title !== MILESTONE
    && outOfRelease([i]).length === 0).length;
  const sum = onRelease + later + out + none;
  return `It reconciles with the figure above: ${onRelease} block this release, ${later} sit on a later `
    + `milestone, ${out} ${out === 1 ? "is" : "are"} deliberately out of the release`
    + `${unclassifiedClauseOf(none)}. ${onRelease} + ${later} + ${out} + ${none} = ${sum}${disagreementOf(sum, editionFacts.open.length)}`;
}

/**
 * @param none how many open items are neither on the milestone nor labelled out of it
 */
function unclassifiedClauseOf(none: number) {
  return none === 0
    ? ", and none are unclassified"
    : `, and ${none} carr${none === 1 ? "ies" : "y"} neither a milestone nor that label, which the rule `
      + "does not allow — they are counted here and in no milestone figure";
}

/**
 * @param sum the four buckets added together
 * @param total the open-items total the sum must equal
 */
function disagreementOf(sum: number, total: number) {
  return sum === total ? ""
    : `, which does NOT equal the ${total} above — a row is being counted twice or not at all, `
      + "and this figure should not be relied on until that is explained";
}

/** What the value column says for the most recent check: the verdict, and whether it is explained.
 *
 * A BARE VERDICT HERE IS THE COMPRESSION `orchestrator` WARNED ABOUT, in their words: "please do not let
 * the document compress FAIL and 0 asserted into one word. They are the two halves of the claim and the
 * second is the one that means anything to a reader." A reader scans this column; "FAIL" alone in it says
 * the opposite of what happened when the finding was that nothing was asserted.
 *
 * So a non-passing verdict that HAS an authored explanation says so -- a fact about the entry, not an
 * interpretation of the result -- and one that does NOT stands alone deliberately, because an unexplained
 * failure should look like one.
 * The verdict comes first in the row, because a reader could not previously see whether the check passed.
 * @param gate the most recent gate result
 * @param worst the gate's worst verdict, or null when it printed none
 * @param given the options
 * @param given.fresh whether the gate result is inside this report's window
 */
function gateHeadline(gate: RecordedGate, worst: GateVerdict | null, { fresh }: GateHeadlineOptions) {
  const explained = worst && worst.verdict !== "PASS" && gate.note ? ", explained below" : "";
  const verdict = worst ? `**${worst.verdict}**${explained} — ` : "";
  return `${verdict}${gate.command}${fresh ? "" : " — older than this report's window"}`;
}

/** Where the most recent gate result came from, and what it said, in the gate's own words.
 *
 * Extracted so `sourceTable` builds a table rather than also composing prose about verdicts -- the same
 * split as `reconciliation`, and for the same reason it kept tripping the complexity limit.
 * The spread is quoted from the gate's own printed line, never retyped, so it is never a stale guess.
 * The gate's own printed sentence is quoted rather than a word chosen here, because a verdict's derivation must be on the page.
 * Whether a failing check blocks anything is a judgement, so it is authored as the entry's note, and this says so when it is absent.
 * The meaning leads, so a verdict is never read before its qualification.
 * @param gate the most recent gate result
 * @param captureAge the gate's own capture spread, or null
 * @param worst the gate's worst verdict, or null when it printed none
 */
function gateSource(gate: RecordedGate, captureAge: string | null, worst: GateVerdict | null) {
  const spread = captureAge ? `; the gate's own capture spread: ${captureAge}` : "";
  const said = worst ? `; the gate's own words: "${worst.line}"` : "; the gate printed no verdict line";
  const meaning = !worst || worst.verdict === "PASS" ? ""
    : (gate.note ? `**What it means:** ${gate.note}`
      : "**No explanation has been recorded for this result**, so this document cannot say whether it "
        + "blocks anything.");
  return (meaning ? `${meaning} ` : "")
    + `Run by the engineer who owns the machines at ${gate.at}, output recorded word for word`
    + spread + said;
}
