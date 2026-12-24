/**
 * A number may appear in the public claim ONLY if a recorded gate output, or a dated measurement record it cites, contains it.
 * Where no gate has printed a figure yet, the claim says the figure is being re-measured, and that sentence is the honest state.
 * The claim never says "no false positives": that phrase is about the web, and what was measured is a corpus.
 * Only the latest gate entry is checked, the one reported() picks as current: older entries are archival and predate this rule.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { reported } from "../../board/board-data.ts";
import { REPO, CLAIM_FILES, claimBlockIn, figuresIn, SKIP_FIXTURE } from "./claim-fixture.ts";

function claimText(): string {
  return CLAIM_FILES.map(claimBlockIn).join("\n");
}

test("the claim never says 'no false positives'", { skip: SKIP_FIXTURE }, () => {
  assert.doesNotMatch(claimText(), /no false positives/i,
    "the claim must state what was measured and on what, never the unbounded phrase");
});

test("every population the claim mentions carries the denominator it was measured on", { skip: SKIP_FIXTURE }, () => {
  for (const file of CLAIM_FILES) assertDenominators(claimBlockIn(file), file);
});

/**
 * Each file is checked on its own, since a denominator in the README does not cover try-it.md.
 * A block may claim nothing instead of stating denominators, but then it may carry no figure, since a figure beside "being re-measured" is the stale claim.
 * Each population states its figure or says it is under re-measurement with a date, since one can be withdrawn while the other stays correct and an undated withdrawal becomes permanent.
 * The date is checked against the whole block, because a superseded figure quoted nearby would otherwise satisfy a population's check and hide a dateless withdrawal.
 * @param claim the claim text of one file
 * @param file the project file the claim comes from, named in each failure
 */
function assertDenominators(claim: string, file: string): void {
  assert.ok(claim.length > 0, `${file} has an empty claim block`);

  if (/being re-measured/i.test(claim)) {
    assert.deepEqual(figuresIn(claim), [],
      `${file} says its figure is being re-measured AND states one. That is the stale claim wearing the `
      + "honest sentence: either give the denominators, or claim nothing until a recorded gate prints "
      + "one.");
    return;
  }
  const POPULATIONS = [
    { what: "the corpus", figure: /[\d,]+\s+conformant\s+records/ },
    { what: "real pages", figure: /[\d,]+\s+conformant\s+real\s+pages/ },
  ] as const;
  const withdrawn = /under\s+re-measurement\s+since\s+\d{4}-\d{2}-\d{2}/i.test(claim);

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
}

const REAL_PAGE_RESULT = /\b\d[\d,]*\s+of\s+\d[\d,]*\b[^\n]*\breal pages\b/i;
/**
 * The date range the gate prints is the age statement of a real-page result, so the recording must keep it.
 * The hour line is printed only above six hours of spread, so its absence is good news and it is never required.
 */
const DATE_RANGE = /\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*\.\.\s*\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b/;
const AS_OF_DATE = /\bas of\s+\d{4}-\d{2}-\d{2}\b/i;

/**
 * A figure phrased this way has no "N of M" pair, so REAL_PAGE_RESULT never matches it and it is checked on its own.
 */
const ON_THE_N_REAL_PAGES = /\bon\s+the\s+\d[\d,]*\s+conformant\s+real\s+pages\s+of\b/i;
/**
 * The date must sit immediately before "on the N conformant real pages of", since a date elsewhere in the same block belongs to a different figure.
 */
const DATED_ON_THE_N_REAL_PAGES = /\b\d{4}-\d{2}-\d{2}\s+on\s+the\s+\d[\d,]*\s+conformant\s+real\s+pages\s+of\b/i;

test("the most recently recorded gate entry keeps the capture spread it printed, if it states a real-page result", () => {
  const { latestGate } = reported();
  if (!latestGate || !REAL_PAGE_RESULT.test(latestGate.output ?? "")) return;

  assert.ok(DATE_RANGE.test(latestGate.output),
    "the most recently recorded gate entry states a real-page result and has been trimmed past the date "
    + "range the gate itself printed, so a figure quoted from it later cannot say as of when (#128): "
    + `${latestGate.command}`);
});

/**
 * A public claim that states a real-page figure must give its as-of date beside it, or a reader cannot tell how old the captures are.
 * @param claim the claim text of one file
 * @param file the project file the claim comes from, named in each failure
 */
function assertRealPageAsOfDate(claim: string, file: string): void {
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
}

test("a public claim stating a real-page figure carries its as-of date beside it", { skip: SKIP_FIXTURE }, () => {
  for (const file of CLAIM_FILES) assertRealPageAsOfDate(claimBlockIn(file), file);
});

test("PROOF: a real-page figure with its as-of date renders normally, and one without does not", () => {
  assert.doesNotThrow(() => assertRealPageAsOfDate(
    "84 of 84 conformant real pages examined and clean, as of 2026-09-06.", "synthetic"));
  assert.throws(() => assertRealPageAsOfDate(
    "84 of 84 conformant real pages examined and clean.", "synthetic"));
});

test("PROOF (#1652): 'on the N conformant real pages of ...' renders normally dated, and not when the "
  + "date is dropped -- #1630's own sentence, reproduced exactly", () => {
  assert.doesNotThrow(() => assertRealPageAsOfDate(
    "Measured 2026-09-14 on the 41 conformant real pages of the calibration set at the shipped floor "
    + "(run 2f9c51aa): 0 criteria asserted wrongly, 422 referred.", "synthetic"));

  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // MUTATION: the exact reproduction the row's Evidence/Open-check describe -- the date dropped, nothing
  assert.throws(() => assertRealPageAsOfDate(
    "Measured on the 41 conformant real pages of the calibration set at the shipped floor (run 2f9c51aa): "
    + "0 criteria asserted wrongly, 422 referred.", "synthetic"),
    /on the N conformant real pages of/,
    "#1630's sentence with its date dropped must be caught -- this is the exact regression #1652 exists "
    + "to close");
});

test("PROOF (#1652): a date belonging to a DIFFERENT figure elsewhere in the block does not excuse this "
  + "figure's own missing date", () => {
  assert.throws(() => assertRealPageAsOfDate(
    "Measured on the 41 conformant real pages of the calibration set: 0 criteria asserted wrongly, 422 "
    + "referred. The 2026-08-24 18-page product-path figure is superseded: re-derived on the 17 of those "
    + "pages still in the corpus, 0 asserted wrongly, 180 referred.", "synthetic"),
    /on the N conformant real pages of/,
    "the 2026-08-24 date belongs to a different, superseded figure and must not source this one");
});

test("PROOF (#1599 M2): a stale figure quoted beside an undated withdrawal does not excuse the missing date", () => {
  assert.throws(() => assertDenominators(
    "84 conformant records the tool asserted no failures on. The real-page figure is under re-measurement. "
    + "The 2026-08-24 figure was 18 conformant real pages, 0 asserted wrongly, 4 referred.",
    "synthetic"),
    /under re-measurement/,
    "a dateless 'under re-measurement.' must fail even with an old real-page figure quoted right beside it");

  assert.doesNotThrow(() => assertDenominators(
    "84 conformant records the tool asserted no failures on. The real-page figure is under re-measurement "
    + "since 2026-09-14. The 2026-08-24 figure was 18 conformant real pages, 0 asserted wrongly, 4 "
    + "referred.",
    "synthetic"));
});

test("the claim block is reachable from the README a stranger opens", { skip: SKIP_FIXTURE }, () => {
  const readme = readFileSync(path.join(REPO, "README.md"), "utf8");
  assert.match(readme, /## What this tool claims, with the number it was measured on/,
    "the claim must be a section of the README, not a hidden comment block");
});
