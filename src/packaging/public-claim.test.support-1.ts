/**
 * Split out of `src/packaging/public-claim.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AS_OF_DATE, CLAIM_FILES, DATED_ON_THE_N_REAL_PAGES, DATE_RANGE, FIGURE, MEASURED_HEADING, NOT_A_MEASURED_CLAIM, NUMERIC_TRANSITION, ON_THE_N_REAL_PAGES, OUTCOME, OUTCOME_HINTS, READING_PAIR, REAL_PAGE_RESULT, RECORD_READING_HEADING, REPO, SKIP_FIXTURE, assertDenominators, assertReadingCopies, assertRealPageAsOfDate, citedMeasurementRecords, claimBlockIn, claimText, figuresIn, readProjectFile, readingPairsIn, recordReadingSection, recordedGateEntries, recordedGateOutput, unsourcedFigures.
 */
// @ts-check

import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { HOME_CHECKOUT } from "../project-config.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";

export /* THE PUBLIC CLAIM CANNOT OUTLIVE ITS MEASUREMENT.
 *
 * The README states what this tool was measured to do, and a stranger acts on that sentence. Every figure
 * in it must be sourceable from a gate result somebody actually ran and recorded verbatim in
 * `docs/board/reported/` -- the same channel the board document quotes, for the same reason.
 *
 * WHY THIS TEST EXISTS AT ALL. The sentence originally proposed for the README carried "88 conformant
 * real pages". That number appears nowhere: the project's own record says 85 in two places and 86 in
 * four, the corpus source has 91 conformant entries, and the gate's last run said "82 of 85". Four
 * numbers for one quantity, and 88 was not among them -- it came from an expectation stated before the
 * capture rather than from a gate. A figure nobody can source is a figure that will still be in the
 * README long after the run it came from.
 *
 * SO: a number may appear in the claim ONLY if a recorded gate output contains it. Where no gate has
 * printed a figure yet, the claim says the figure is being re-measured. That is not a placeholder to be
 * tidied away later -- it is the honest state, and it is what the sentence should say until a run says
 * otherwise.
 */
const REPO = HOME_CHECKOUT;

export /* EVERY file that states the measurement publicly, not just the one somebody remembered.
 *
 * The README was guarded and `docs/try-it.md` -- the page an outside user is SENT -- carried the same
 * sentence unguarded. When the README moved from 1,398 to the measured 1,405, try-it.md kept 1,398, and
 * the guard reported green because it had never been told the second copy existed. That is this repo's
 * fact-stated-twice shape landing on the one number a stranger reads before deciding to trust the tool.
 *
 * `examples/workflow.yml` -- the ONE file `docs/github-action.md` itself tells a reader is "copy-
 * pasteable" -- carried the retired "1,034 conformant records" figure unguarded until #324's V1
 * rehearsal found it, and by then it had already been copied verbatim into a real consumer's own
 * committed workflow: the exact fact-stated-twice failure this list exists to close, landing on the one
 * file a stranger is explicitly told to copy rather than merely read.
 *
 * So the list is the guard. Adding a public claim without adding it here is the only way back in. */
const CLAIM_FILES = ["README.md", "docs/try-it.md", "docs/github-action.md", "examples/workflow.yml"] as const;

export function claimText(): string {
  return CLAIM_FILES.map(claimBlockIn).join("\n");
}

export function claimBlockIn(file: string): string {
  const text = readFileSync(path.join(REPO, file), "utf8");
  const begin = text.indexOf("<!-- CLAIM:BEGIN");
  const end = text.indexOf("<!-- CLAIM:END");
  assert.ok(begin !== -1 && end > begin,
    `${file} has no CLAIM:BEGIN/CLAIM:END block, so nothing checks what the tool claims publicly there`);
  return text.slice(begin, end);
}

export function recordedGateOutput(): string {
  // ONE FILE PER GATE ENTRY since #159 -- the single JSON file conflicted whenever two agents recorded
  // into it. The QUESTION is unchanged: every figure in the claim must appear in some gate's verbatim
  // output, so this reads the directory and joins what it finds rather than trusting one file's shape.
  return recordedGateEntries().join("\n");
}

export /** Every recorded gate entry's own verbatim output, ONE STRING PER ENTRY -- never pre-joined. #1599: the
 * in-block figure test below still wants one big string (a figure sourced anywhere is enough for the
 * measured claim proper), but a figure sourced OUTSIDE the block also has to answer "beside what", and
 * that question only makes sense per entry -- a joined string cannot say which entry a figure and an
 * outcome word came from, so it cannot tell "422 came from the same table row 'referred' names" from "422
 * happened to sit in some other entry's timestamp". */
function recordedGateEntries(): string[] {
  const dir = path.join(REPO, "docs/board/reported/gates");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")).output ?? "");
}

export /** A MEASUREMENT RECORD a claim may cite instead of a gate entry (a11ign#4531, seen at the a11ign#4960 pin).
 *
 * The project replaced "under re-measurement" with the per-page capture time, dated and linked to
 * `docs/capture-cost.md`, a document that names each run and is itself headed "Measured <date>". A figure there
 * is sourced from a recorded measurement, which is what this file asks of every figure; what it does NOT accept
 * is a link to any page, so a record counts only when (1) the link resolves to a file that exists in the
 * project, and (2) that file's own opening lines say "Measured <ISO date>". The figure must then appear in the
 * record's text, so a figure the record does not hold is still refused (the controls below). */
const MEASURED_HEADING = /^Measured\s+\d{4}-\d{2}-\d{2}/m;

export const readProjectFile = (rel: string): string | undefined =>
  existsSync(path.join(REPO, rel)) ? readFileSync(path.join(REPO, rel), "utf8") : undefined;

export /** The figures of `block` that no gate output and no record the block cites holds. */
function unsourcedFigures(file: string, block: string, gates: string, read = readProjectFile): string[] {
  const records = citedMeasurementRecords(file, block, read).join("\n");
  const sourced = (n: string) => [gates, records].some((src) => src.includes(n) || src.includes(n.replace(/,/g, "")));
  return figuresIn(block).filter((n) => !sourced(n));
}

export function citedMeasurementRecords(fromFile: string, text: string, read: (rel: string) => string | undefined): string[] {
  const dir = path.posix.dirname(fromFile);
  const records: string[] = [];
  for (const link of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
    const rel = path.posix.normalize(path.posix.join(dir, link[1]));
    const body = read(rel);
    if (body !== undefined && MEASURED_HEADING.test(body.split("\n").slice(0, 8).join("\n"))) records.push(body);
  }
  return records;
}

export /** Figures a reader would act on. Years and version-like tokens are not claims about measurement. */
function figuresIn(text: string): string[] {
  const body = text
    .replace(/<!--[\s\S]*?-->/g, " ")                              // the marker comments are not the claim
    // AN ISO DATE IS NOT A MEASUREMENT, and it took a withdrawal to notice. `2026-09-06` was read as the
    // figures 09 and 06 and demanded of the gate output, so the sentence "under re-measurement since
    // <date>" could not be written at all -- the guard blocking the one honest thing to say when a
    // figure is withdrawn. Same reasoning as the year filter below: a date is a claim about WHEN, never
    // about what was measured.
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  return [...new Set((body.match(/\b\d[\d,]*\b/g) ?? [])
    .filter((n) => !/^(19|20)\d\d$/.test(n.replace(/,/g, ""))))];
}

export /** #1604: these subtests read a11ign's own public claim block, README, CLAUDE.md and docs/board/reported records (docs/project-tree-dependency.md, row 1604). The fixture project carries none of them, so they skip there and run wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture has no public claim block, README claim or recorded gate entries: these assert a11ign's own published measurements, which only the a11ign checkout carries";

export function assertDenominators(claim: string, file: string): void {
  assert.ok(claim.length > 0, `${file} has an empty claim block`);

  // A BLOCK MAY CLAIM NOTHING, and that is the one alternative to stating the denominators. This file's
  // own header already blesses it: *"where no gate has printed a figure yet, the claim says the figure is
  // being re-measured -- that is not a placeholder to be tidied away later, it is the honest state."*
  //
  // `docs/github-action.md` is why it needed saying in code. It carried "zero false positives across
  // 1,034 conformant records" while the README said 1,183 and the guarded claim said 1,405 -- three
  // documents, one measurement, and only 1,405 in a recorded gate. Requiring denominators there would
  // have forced a number to be PICKED, which is a judgement about what the page claims and not a
  // mechanism.
  //
  // NOT ABUSABLE, because the escape is conditional on claiming nothing: a block that says it is being
  // re-measured must carry NO figure at all. "Being re-measured, and by the way it was 1,034" is the
  // stale claim wearing the honest sentence, so it is refused by the same check.
  if (/being re-measured/i.test(claim)) {
    assert.deepEqual(figuresIn(claim), [],
      `${file} says its figure is being re-measured AND states one. That is the stale claim wearing the `
      + "honest sentence: either give the denominators, or claim nothing until a recorded gate prints "
      + "one.");
    return;
  }
  // A POPULATION IS WITHDRAWN INDEPENDENTLY, not the whole block. On 2026-09-06 a refreshed baseline
  // produced findings on real pages an older baseline had passed, so the REAL-PAGE figure had to be
  // withdrawn while the CORPUS figure was untouched and still correct. The block-level escape above
  // could not express that: it is all-or-nothing, so honouring it would have withdrawn a good claim to
  // withdraw a bad one, and keeping the block would have gone on publishing a figure under
  // investigation.
  //
  // So each population states its figure OR says it is under re-measurement WITH A DATE. The date is
  // the load-bearing part: "under re-measurement" with no date is how a withdrawal becomes permanent
  // furniture, and this repo has paid for exactly that shape more than once.
  //
  // `\s+` rather than a literal space throughout: these files hard-wrap, so a figure and the population
  // it counts are routinely split across a line break. A literal space passed on the corpus figure and
  // failed on the real-page one purely because of where the line happened to end.
  const POPULATIONS = [
    { what: "the corpus", figure: /[\d,]+\s+conformant\s+records/ },
    { what: "real pages", figure: /[\d,]+\s+conformant\s+real\s+pages/ },
  ] as const;
  const withdrawn = /under\s+re-measurement\s+since\s+\d{4}-\d{2}-\d{2}/i.test(claim);

  // #1599 M2: A FIGURE STATED BESIDE "UNDER RE-MEASUREMENT." IS STILL A WITHDRAWAL WITH THE DATE DROPPED,
  // not a population that has "stated its figure". Without this, the loop below reads `figure.test(claim)`
  // and `continue`s the moment ANY denominator-shaped phrase appears ANYWHERE in the block -- including a
  // superseded figure quoted alongside its own withdrawal ("...is superseded: re-derived on the 17 of
  // those pages still in the corpus...") -- so a dateless "under re-measurement." never gets asked for its
  // date at all as long as some old number is still sitting in the same paragraph. Checked unconditionally,
  // against the whole block, because a stale-date defect is a defect wherever it sits, not only in a
  // paragraph a POPULATIONS regex happens to miss.
  if (/under\s+re-measurement\b/i.test(claim)) {
    assert.ok(withdrawn,
      `${file} says a figure is "under re-measurement" with no "since <date>" beside it. A figure still `
      + "quoted nearby (a superseded number, a historical reference) does not make this a stated claim -- "
      + "it is a withdrawal, and an undated withdrawal is how a stale number becomes permanent furniture.");
  }

  for (const { what, figure } of POPULATIONS) {
    if (figure.test(claim)) continue;
    assert.ok(withdrawn,
      `${file}'s claim states no figure for ${what} and does not say it is under re-measurement with a `
      + "date. A population is either measured and stated, or withdrawn and dated — silence about one "
      + "reads to a stranger as a claim not made, and this project has had both of those be wrong.");
  }
  // PINNED AS A SHAPE, NEVER AS A LITERAL. The corpus assertion once read `/1,398 conformant records/`,
  // so the moment the corpus grew the guard did not merely fail to notice -- it REQUIRED the stale
  // number, and updating the claim to the measured 1,405 would have failed the test protecting the
  // claim. A test that pins a figure it does not source is a test that enforces staleness.
}

export /* A REAL-PAGE FIGURE STATES ITS AGE BESIDE IT -- issue #128.
 *
 * `rules:real-pages` prints its own date-range and hour-spread line -- "*** 298 hour(s) between the
 * oldest and newest, so this compares a MIXED population against one baseline" -- and what reached
 * `docs/board/reported.json` was a bare "PASS — all 84 of 84 ... examined and clean", with no date range
 * and no hour spread. That bare figure is what travelled into the README, `docs/try-it.md` and the
 * release's real-page claim: four places carrying "84 of 84" and none of them able to say as of when. A
 * refreshed baseline invalidated it the same night, and it was caught by a person noticing, not by
 * anything in the pipeline being able to tell.
 *
 * So two things are checked, matching the row's own two acceptance cases: the RECORDING keeps the spread
 * the gate printed (an entry that has been trimmed past it is the defect at its source), and a PUBLIC
 * CLAIM stating a real-page figure carries its as-of date beside it, the same way the denominator and the
 * withdrawal already are required above. */
const REAL_PAGE_RESULT = /\b\d[\d,]*\s+of\s+\d[\d,]*\b[^\n]*\breal pages\b/i;

export const DATE_RANGE = /\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*\.\.\s*\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b/;

export const AS_OF_DATE = /\bas of\s+\d{4}-\d{2}-\d{2}\b/i;

export // #1652: #1630's own sentence -- "Measured 2026-09-14 on the 41 conformant real pages of the calibration
// set" -- carries no "N of M" pair at all, so REAL_PAGE_RESULT above never fired on it and its date could
// be dropped with nothing catching it (all three of this row's Acceptance files stayed 40/40 green on the
// reproduction). This is a SEPARATE shape, matched independently of REAL_PAGE_RESULT so a future edit to
// one cannot silently stop covering the other.
//
// THE DATE MUST SIT BESIDE THIS FIGURE, NOT MERELY SOMEWHERE IN THE BLOCK -- #1599 M2's own lesson,
// applied here rather than re-learned: README.md's block also carries the superseded product-path
// figure's own date ("The 2026-08-24 18-page product-path figure is superseded...") in the same
// paragraph, so a check that asked only "does AS_OF_DATE match anywhere in this claim" would read the
// 41-page figure as dated by a date that belongs to a different figure entirely. So the date is required
// immediately before "on the N conformant real pages of", the exact position #1630's real sentence
// already uses it in, rather than as a bare co-occurrence.
const ON_THE_N_REAL_PAGES = /\bon\s+the\s+\d[\d,]*\s+conformant\s+real\s+pages\s+of\b/i;

export const DATED_ON_THE_N_REAL_PAGES = /\b\d{4}-\d{2}-\d{2}\s+on\s+the\s+\d[\d,]*\s+conformant\s+real\s+pages\s+of\b/i;

export function assertRealPageAsOfDate(claim: string, file: string): void {
  if (REAL_PAGE_RESULT.test(claim)) {
    assert.match(claim, AS_OF_DATE,
      `${file} states a real-page figure with no "as of <date>" beside it, so a reader cannot tell how old `
      + "the captures behind it are (#128). State the date the gate ran, the way the denominator and the "
      + "withdrawal are already required above.");
    return;
  }
  if (ON_THE_N_REAL_PAGES.test(claim)) {
    assert.match(claim, DATED_ON_THE_N_REAL_PAGES,
      `${file} states a real-page figure phrased "on the N conformant real pages of ..." with no date `
      + "immediately beside it, so a reader cannot tell how old the captures behind it are (#128, #1652). "
      + 'State the date right before "on the N conformant real pages of", the way #1630\'s own sentence '
      + "does -- a date elsewhere in the same block belongs to a different figure and does not count.");
    return;
  }
  // withdrawn, or states no real-page figure at all -- covered above
}

export /* #2451: THE CALIBRATION READING IS ONE PAIR IN THREE FILES, AND THE README'S COPY IS THE ANCHOR.
 *
 * `N criteria asserted wrongly, M referred` sits in README's claim block, in CLAUDE.md and in the record's
 * current-reading section. The README's copy is the one the sourcing test above ties to a recorded gate, so
 * the other two are compared to IT and not to a literal here -- a literal would be the test that enforces
 * staleness (see the note after `assertDenominators`). Why CLAUDE.md is compared without being scanned is
 * answered beside `CLAIM_FILES`, in the #1599 note.
 *
 * `\s+` between the words because all three files hard-wrap, and the record's copy does split across a
 * line ("asserted wrongly,\n395 referred."). Only the "criteria asserted wrongly" phrasing is the current
 * reading: the record's superseded paragraph says "0 asserted wrongly, 422 referred" without "criteria",
 * which is why it can sit in the same section and not be mistaken for a second current reading.
 *
 * The THIRD copy the row's Open-check lists (`operational-lessons.md`, "CLAUDE.md's index prose, before
 * #2217 shortened it") is a verbatim archive of what CLAUDE.md said at that date and is dated in its own
 * text, so it is deliberately outside the section this reads. */
const READING_PAIR = /\b(\d[\d,]*)\s+criteria\s+asserted\s+wrongly,\s+(\d[\d,]*)\s+referred\b/g;

export const RECORD_READING_HEADING = "## What ASSERTED versus REFERRED was measured at";

export function recordReadingSection(): string {
  const text = readFileSync(path.join(REPO, "docs/operational-lessons.md"), "utf8");
  const begin = text.indexOf(`\n${RECORD_READING_HEADING}\n`);
  assert.ok(begin !== -1,
    `docs/operational-lessons.md has no "${RECORD_READING_HEADING}" section, so the record's copy of the `
    + "calibration reading is not being compared with anything (CLAUDE.md links to that heading)");
  const next = text.indexOf("\n## ", begin + 1);
  return text.slice(begin, next === -1 ? undefined : next);
}

export function assertReadingCopies(copies: { readme: string; claude: string; record: string }): void {
  const anchor = readingPairsIn(copies.readme);
  assert.ok(anchor.length <= 1,
    `README's claim block states the calibration reading ${anchor.length} times (${anchor.join(" | ")}), so `
    + "there is no single reading for CLAUDE.md and the record to be compared with");
  if (anchor.length === 0) {
    // Withdrawn is the ONE honest way for the README to state no pair, and it must say so: without this an
    // edit to the README's phrasing blinds the regex above and both comparisons below pass on nothing.
    assert.match(copies.readme, /under\s+re-measurement\b/i,
      "README's claim block states no `N criteria asserted wrongly, M referred` pair and does not say it is "
      + "under re-measurement, so this guard can no longer see the reading it exists to compare");
    assert.deepEqual([readingPairsIn(copies.claude), readingPairsIn(copies.record)], [[], []],
      "README's claim block has withdrawn the calibration reading, but CLAUDE.md or "
      + "docs/operational-lessons.md still states one -- the stale claim, wearing a file nobody scans");
    return;
  }
  assert.deepEqual(readingPairsIn(copies.claude), anchor,
    `CLAUDE.md's calibration reading is not README's (${anchor[0]}). Move it in the same change that moved `
    + "the README's; the README's is the one a recorded gate sources.");
  assert.ok(readingPairsIn(copies.record).includes(anchor[0]),
    `docs/operational-lessons.md's "${RECORD_READING_HEADING}" section does not state README's calibration `
    + `reading (${anchor[0]}) as its current one. Move it in the same change that moved the README's.`);
}

export function readingPairsIn(text: string): string[] {
  return [...text.matchAll(READING_PAIR)]
    .map(([, wrong, referred]) => `${wrong.replace(/,/g, "")} asserted wrongly, ${referred.replace(/,/g, "")} referred`);
}

export const OUTCOME =
  /\b(false positives?|false negatives?|true positives?|asserted wrongly|conformant records?|conformant pages?)\b/i;

export const FIGURE = /\b(zero|no|\d[\d,]*)\b/i;

export const NUMERIC_TRANSITION = /\d[\d,]*\s*(?:→|->)\s*\d[\d,]*/;

export /**
 * #1599: A FIGURE IS SOURCED BY ITS PHRASE, NOT BY ITS DIGITS. The bug this row fixes: `gates.includes(n)`
 * asked only whether a figure's digits occur anywhere in the ENTIRE joined corpus of every gate ever
 * recorded, so "41" was "sourced" by a diff hunk header (`41c41`) and "422" by a timestamp
 * (`…30-422Z-…`) in some unrelated entry -- neither gate said anything about this claim at all.
 *
 * The fix asks a narrower, truthful question: does ONE recorded gate ENTRY contain this figure as its own
 * token (not a fragment of a longer number, a hash, or a timestamp) AND, in that SAME entry, the outcome
 * word the claim uses it beside ("referred", "asserted wrongly", "conformant records", ...)? A gate's own
 * output is often a TABLE ("floor scored conformant asserted-wrongly ... referred" with the figures in a
 * row below it) rather than the claim's own prose shape, so this does not require the exact phrase as a
 * contiguous substring -- only that the figure and the word it is claimed beside came from the same run.
 */
const OUTCOME_HINTS: readonly RegExp[] = [
  /\bfalse\s+positives?\b/i,
  /\bfalse\s+negatives?\b/i,
  /\btrue\s+positives?\b/i,
  /\basserted\b/i,
  /\bwrongly\b/i,
  /\bconformant\b/i,
  /\brecords?\b/i,
  /\bpages?\b/i,
  /\breferred\b/i,
];

export /**
 * Reads like a measured claim and is not one. A REASON, never a bare line number — the discipline every
 * EXEMPT table in this repository uses, and the reason this list cannot quietly grow into an excuse.
 *
 * Keyed on a distinctive SUBSTRING rather than a line number, because line numbers drift with every edit
 * above them and an entry that silently stops matching is an exemption for a problem that moved.
 */
const NOT_A_MEASURED_CLAIM: Record<string, string> = {
  "concentrate in the two subjective criteria":
    "Guidance about WHERE false positives occur, with no figure attached to an outcome — the numbers in "
    + "the sentence are criterion identifiers (2.4.4, 2.4.6), not a measurement.",
  "Exits non-zero on **any** false positive":
    "Describes what a COMMAND does, not what a run measured. 'any' is a threshold in the tool's "
    + "behaviour; there is no denominator here to go stale.",
  "the layer with zero false positives":
    "A back-reference to the claim proper, not an independent measurement — it carries no denominator, so "
    + "there is nothing for a gate to source. If it ever gains one it stops matching this entry and this "
    + "guard asks for it.",
  "asserts something about the web":
    "The chief executive's RULING about phrasing, quoted. It exists to forbid a sentence, so matching the "
    + "forbidden words is the point of it.",
  "judges screen-reader evidence against WCAG":
    "A table row describing what the layer IS. Its figures are criterion counts in prose, not a measured "
    + "result over a corpus.",
  "always on, [`packages/judge/src/rules.ts`]":
    "A pointer to where the layer lives. The figure is a file path fragment and a criterion count.",
  "Measured against a local **Qwen":
    "A measurement of a THIRD-PARTY model's throughput, not of this tool's findings — no gate here "
    + "produces it and none should. It states its own apparatus in the sentence.",
  "runs through the `applyGate` seam":
    "Describes a code seam and cites a file, not a result.",
  "The strongest evidence so far is structural rather than a number":
    "Says explicitly that it is NOT a number. Matched only because 'false positives' appears in the "
    + "sentence arguing that point.",
  "The suite currently reports full recall":
    "`docs/METHODOLOGY.md` governs this one and forbids quoting it as a headline; the sentence carries "
    + "that caveat inline. It is the eval fixtures, not the corpus gate, and has no recorded gate by "
    + "design.",
  "Measured in `907ed704`": "#338: a REAL measurement -- verbatim in the commit cited inline, 2026-08-03 "
    + "-- but it predates the board-recording mechanism (introduced 2026-09-06) entirely and describes a "
    + "one-time corpus audit taken when this rule pair was added, not a recurring board-gate metric this "
    + "guard's `docs/board/reported.json` sourcing was built to represent. Two other paths were tried and "
    + "both were worse: writing a fabricated `reported.json` entry would claim a live gate run nobody "
    + "performed just now, and verifying the citation against `git log` fails in CI's OWN checkout -- "
    + "`actions/checkout@v4` defaults to `fetch-depth: 1` for this job, so the commit this cites is not an "
    + "object CI's shallow clone has, and a check that can never pass under real conditions is worse than "
    + "no check. Accepted here with its provenance stated in the prose itself (the hash), checkable by "
    + "hand, rather than machine-verified.",
  // #1599: THREE NEW ENTRIES, found by switching the sourcing check from "digits anywhere" to "this "
  // figure, beside this outcome word, in the same gate entry" -- none of these three ever had a gate to
  // be sourced from; they passed only because their digits happened to occur somewhere in the corpus.
  "true positives: the search box is announced as a bare `edit`":
    "The three digits here (3.3.2, 4.1.2) are WCAG CRITERION NUMBERS in parentheses, not a count -- "
    + "`news.ycombinator.com`'s '3 findings, all true positives' is the actual claim, but it sits on the "
    + "PREVIOUS physical line (these files hard-wrap), which this LINE-scoped check never joins to this "
    + "one. No gate has ever recorded 'true positive' as a word at all -- there is no board-gate metric "
    + "for it, only this one demo run's own transcript, which is not machine-checkable here.",
  "3 findings, all true positives, none from the trained scorer":
    "A real, reproduced measurement (#1367: the V1 rehearsal's original run, its re-run, and a fresh "
    + "capture at commit `a8894c27`, all found the same 3 axe-core violations) with its provenance stated "
    + "inline, the same class as the 'Measured in `907ed704`' entry above -- but there is no board-gate "
    + "metric named 'true positive' for ANY recorded gate to source this figure from (checked: the word "
    + "never appears in `docs/board/reported/gates/`), so it is disclosed rather than machine-sourced.",
  // #2089: THREE ENTRIES for #1663's reach-variance finding, landed by #2049. All three carry figures
  // from the SWEEP's own instrumentation (`domCensus`, reach counts) over six recorded samples of
  // `w3.org/WAI`. Recorded gates DO print a `census heading=N link=N` line -- but only for the pages in
  // the real-pages job (`edinburgh-castle link=1`, `leeds link=74`), never for `w3.org/WAI`, and no gate
  // records a REACH count for any page at all. So there is no entry for these figures to be sourced from.
  "held constant at `link=75` while reach went":
    "#1663's six-sample instrument reading, not a board-gate metric. `link=75` is this page's own "
    + "`domCensus`, and 13/17/40/80 are how many links the SWEEP reached across six samples -- the whole "
    + "point of the sentence is that the two diverge. No recorded gate runs `w3.org/WAI` (the real-pages "
    + "job's census lines cover other pages), and no gate records a reach count for any page, so neither "
    + "figure has an entry to co-occur with. The provenance is the six samples named in the sentence.",
  "Only the last step, 80 → 84, is the live page changing":
    "The same six-sample instrument reading as the entry above, carrying its one genuine page-change "
    + "step. It is a statement about a LIVE third-party page moving between two captures, which no gate "
    + "in this repository measures and none should -- a recorded gate would pin a number that w3.org is "
    + "free to change again tomorrow. Disclosed with its apparatus (the census moved with it) inline.",
  "figures rest on the census above rather than on identity":
    "A back-reference to the two entries above, stating which evidence the 13 → 80 figures DO rest on -- "
    + "it introduces no measurement of its own. `UNCOMPARABLE` is `compareIdentity`'s verdict word, not "
    + "an outcome a gate scores, and the three result fixtures it describes are fixtures precisely "
    + "because they dropped what `documentIdentity` reads. Nothing here is sourceable, by construction.",
  "headings went 5":
    "Measured once on this project's own local test page, illustrating what a consent-overlay swallowing "
    + "the whole run looks like -- the same class as the 'Measured in `907ed704`' entry above (a real, "
    + "reproducible measurement predating the board-recording mechanism) but with no commit to cite: it "
    + "describes the TOOL's behaviour on a fixture page anyone can reload, not a corpus/real-page metric "
    + "`docs/board/reported/` was built to track.",
};
