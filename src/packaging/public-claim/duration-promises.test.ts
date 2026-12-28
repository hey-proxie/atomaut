/**
 * A number may appear in the public claim ONLY if a recorded gate output, or a dated measurement record it cites, contains it.
 * Where no gate has printed a figure yet, the claim says the figure is being re-measured, and that sentence is the honest state.
 * The claim never says "no false positives": that phrase is about the web, and what was measured is a corpus.
 * Only the latest gate entry is checked, the one reported() picks as current: older entries are archival and predate this rule.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { citedMeasurementRecords, CLAIM_FILES, readProjectFile, REPO, SKIP_FIXTURE } from "./claim-fixture.ts";
import type { ClaimParagraph } from "./index.types.ts";

/**
 * A duration promise carries no digit, so the numeral scan cannot see it, and it is read by paragraph because these files hard-wrap.
 * A promise no recorded measurement backs is withdrawn: it says the exact timing is under re-measurement rather than asserting a duration.
 */
const DURATION_PROMISE = /\b(?:takes?|took|expect(?:s|ed)?|costs?)\b/i;
const DURATION_UNIT = /\b(?:minutes?|seconds?|hours?)\b/i;

const UNDER_REMEASUREMENT = /under\s+re-measurement\s+since\s+\d{4}-\d{2}-\d{2}/i;

/**
 * Reads like a duration promise and is not one worth sourcing. Same discipline as `NOT_A_MEASURED_CLAIM`
 * above: a REASON, never a bare line number, keyed on a distinctive substring so a moved or edited
 * sentence silently stops matching rather than silently keeping a stale exemption alive.
 */
const NOT_A_DURATION_CLAIM: Record<string, string> = {
  "Getting one takes ~20 minutes":
    "Setup time for provisioning NVDA once, not a claim about how long a capture or a run takes -- no "
    + "capture gate has ever measured, or should measure, a one-time Windows setup step.",
  "the real cost of the two hours":
    "Refers back to this page's own title-level time budget for the whole exercise (setup plus "
    + "evaluation), not a measured capture duration -- there is no gate that could source a reader's own "
    + "time investment in trying the tool.",
  "Was it worth the minutes it cost":
    "A question posed TO the reader in a self-assessment checklist, not a promise made BY this page -- "
    + "there is nothing here for a gate to source because nothing here asserts a duration.",
  "checked before you spend the minutes":
    "'Spend the minutes' is idiomatic for wasted effort, not a duration figure, and the promise-verb match "
    + "in the same bullet ('takes us one capture to answer') counts CAPTURES, not time -- there is no "
    + "duration claim in this sentence for a gate to source.",
  "Expect three to eight minutes for a real page":
    "#1060, superseding #396's entry for the same sentence, itself superseded 2026-09-19 by #311's "
    + "reconciliation with #915. A REAL, sourced duration promise -- 3 m 14 s / 3 m 45 s / 4 m 14 s / "
    + "4 m 32 s / 4 m 38 s / 4 m 50 s / 5 m 48 s / 5 m 52 s / 6 m 35 s / 7 m 52 s / 7 m 54 s across eleven "
    + "real-page runs, cited inline with the issues that recorded them (#311, #915). Still a one-time "
    + "orchestrator-run timing measurement rather than a recurring board-gate metric, and still disclosed "
    + "in the prose rather than machine-verified, for the reason #338 settled on: verifying an inline "
    + "citation against git history fails in CI's shallow checkout. WHAT CHANGED (2026-09-19): #915's own "
    + "edit narrowed the population to five runs and a FOUR-to-eight range, silently dropping #311's other "
    + "six measured runs -- including 3 m 14 s, the genuine fastest of the eleven, which sits below that "
    + "floor. product-manager's 2026-09-11 ruling on #311 had already decided THREE-to-eight for exactly "
    + "this reason; the reconciliation restores it with the fuller n. This guard could not see the earlier "
    + "drift, because it asks whether a duration promise is SOURCED and not whether the source agrees with "
    + "it. `try-it-runnable.test.ts` asks the second question.",
  "Expect three to eight minutes**, per the measurement above":
    "The second mention of the same measurement, in the 'how long a large page takes' section -- same "
    + "sourcing, same reasoning as the entry above; kept separate because #313's own history is that a "
    + "figure fixed in one copy and left stale in a second is this repo's most expensive recurring shape. "
    + "#1060 pins the two copies EQUAL as well as classifying them separately: the range stated anywhere "
    + "on the page must match the one inside the timing block.",
  "The snippets above set `timeout-minutes: 20` on the job":
    "#1518: a designed CEILING, not a promise about how long a run takes -- its derivation (a bit over "
    + "twice the slowest job measured, 9 m 20 s) is stated inline against figures the same paragraph "
    + "already gives, not read from a recorded gate. The thing this guard exists to catch is a duration "
    + "promised and never checked against reality; a deliberately generous safety margin is a different "
    + "claim, and #1518's own account is that NO ceiling at all is the defect.",
  "| a Windows machine already |":
    "#1060: one-time SETUP times in a routing table (about twenty minutes with a Windows machine, 1.5-2 "
    + "hours to build a VM), the same class as 'Getting one takes ~20 minutes' above and for the same "
    + "reason: no capture gate has ever measured, or should measure, a one-time Windows setup step.",
};

function assertDurationClaimSourced(file: string): void {
  const discovered = durationClaimParagraphsOutsideBlocks(file);
  const offenders = discovered
    .filter(({ text }) => Object.keys(NOT_A_DURATION_CLAIM).every((key) => !text.includes(key)))
    .filter(({ text }) => !UNDER_REMEASUREMENT.test(text))
    .filter(({ text }) => !citesMeasurementRecord(file, text))
    .map(({ line, text }) => `  ${file}:${line}  ${text.slice(0, 120)}`);

  assert.deepEqual(offenders, [],
    "these paragraphs promise a time or duration, sit outside the claim block, and neither cite a "
    + "recorded measurement nor say the timing is under re-measurement:\n" + offenders.join("\n")
    + "\n\nEither cite a recorded gate's timing inside a CLAIM block, say the timing is 'under "
    + "re-measurement since <date>', classify the sentence in NOT_A_DURATION_CLAIM with a reason, or "
    + "do not promise a duration at all.");
}

/**
 * A duration promise that dates its measurement and links the record it came from is sourced by the same rule as a figure: the record must exist and be headed 'Measured <date>'.
 * @param file the project file the paragraph comes from, whose links resolve from its folder
 * @param text the paragraph to check
 * @param read reads a project file by its path, or returns undefined when it is absent
 */
function citesMeasurementRecord(file: string, text: string, read = readProjectFile): boolean {
  return /\bMeasured\s+\d{4}-\d{2}-\d{2}\b/.test(text) && citedMeasurementRecords(file, text, read).length > 0;
}

/**
 * Paragraphs (outside every claim block) that promise a duration, keyed by the line their text starts on.
 * @param file the project file to read, relative to the repository root
 */
function durationClaimParagraphsOutsideBlocks(file: string): ClaimParagraph[] {
  return durationClaimParagraphsIn(readFileSync(path.join(REPO, file), "utf8"));
}

/**
 * The pure half of `durationClaimParagraphsOutsideBlocks`, so the paragraph logic is testable on synthetic text.
 * A paragraph straddling the claim block is never outside it, and a markdown list has no blank line between items, so each list item starts its own paragraph.
 * @param source the whole text of one project file
 */
function durationClaimParagraphsIn(source: string): ClaimParagraph[] {
  const lines = source.split("\n");
  const found: ClaimParagraph[] = [];
  let isInClaimBlock = false;
  let para: string[] = [];
  let paraStartLine = 1;
  let isParaTouchedBlock = false;
  const flush = () => {
    if (!isParaTouchedBlock && para.length > 0) {
      const text = para.join(" ");
      if (DURATION_PROMISE.test(text) && DURATION_UNIT.test(text)) {
        found.push({ line: paraStartLine, text });
      }
    }
    para = [];
    isParaTouchedBlock = false;
  };
  const LIST_ITEM = /^(?:[-*]|\d+\.)\s/;
  const takeLine = (rawLine: string, index: number) => {
    const line = rawLine.trim();
    if (line.includes("CLAIM:BEGIN")) isInClaimBlock = true;
    if (isInClaimBlock) isParaTouchedBlock = true;
    if (line.includes("CLAIM:END")) isInClaimBlock = false;
    if (line === "") {
      flush();
      return;
    }
    if (LIST_ITEM.test(line)) flush();
    if (para.length === 0) paraStartLine = index + 1;
    para.push(line);
  };
  for (const [index, rawLine] of lines.entries()) takeLine(rawLine, index);
  flush();
  return found;
}

test("every time/duration promise outside the claim block is sourced, disclosed, or classified", { skip: SKIP_FIXTURE }, () => {
  for (const file of CLAIM_FILES) assertDurationClaimSourced(file);
});

const read = (relative: string) => (relative === "docs/cost.md" ? "Measured 2026-09-24 at protocol 21.\n" : undefined);

test("PROOF: a dated duration promise is sourced only by a record that exists, and an undated one is not", () => {
  const dated = "A capture takes 105 s. Measured 2026-09-24 and not refreshed since ([cost](./docs/cost.md)).";
  assert.equal(citesMeasurementRecord("README.md", dated, read), true);
  assert.equal(citesMeasurementRecord("README.md", dated.replace("2026-09-24", "recently"), read), false,
    "no date, no measurement: 'Measured recently' is not a reading");
  assert.equal(citesMeasurementRecord("README.md", dated.replace("docs/cost.md", "docs/gone.md"), read), false,
    "a link to a record that does not exist sources nothing");
});

test("every duration classification still matches a real sentence", { skip: SKIP_FIXTURE }, () => {
  const text = CLAIM_FILES
    .flatMap((file) => durationClaimParagraphsOutsideBlocks(file).map((p) => p.text))
    .join("\n");
  for (const [key, reason] of Object.entries(NOT_A_DURATION_CLAIM)) {
    assert.ok(reason.length > 40, `NOT_A_DURATION_CLAIM["${key}"] needs a real reason, not a placeholder`);
    assert.ok(text.includes(key),
      `NOT_A_DURATION_CLAIM["${key}"] no longer matches any discovered paragraph -- the prose was edited `
      + "or the scan drifted. Delete the entry, or re-check the signature.");
  }
});

test("PROOF: a duration promise with no unit, and a unit with no promise verb, are both NOT matched", () => {
  assert.equal(DURATION_PROMISE.test("A capture is around a minute on an ordinary page.")
    && DURATION_UNIT.test("A capture is around a minute on an ordinary page."), false,
    "'is' is not a promise verb -- this sentence alone must not trip the guard, or it would fire on any "
    + "prose that merely mentions a duration in passing");
  assert.ok(DURATION_PROMISE.test("Expect the run to take a few minutes.")
    && DURATION_UNIT.test("Expect the run to take a few minutes."),
    "and the sentence this row is about must still match, or the guard covers nothing");
});

test("PROOF: durationClaimParagraphsIn joins a wrapped paragraph and reads the whole thing", () => {
  const found = durationClaimParagraphsIn(
    "Expect the run to take a few minutes. Timing is under re-measurement since\n2026-09-07 (#311).");
  assert.equal(found.length, 1, "the two-line paragraph must be read as ONE paragraph, not discarded or "
    + "split into two half-sentences neither of which matches both signatures");
  assert.match(found[0].text, UNDER_REMEASUREMENT,
    "the re-measurement sentence that continues on the NEXT physical line must be read as part of the "
    + "same paragraph, or a duration promise and its own sourcing two lines below it would never be seen "
    + "together");
});

test("PROOF: a markdown LIST does not join unrelated bullets into one paragraph", () => {
  const found = durationClaimParagraphsIn(
    "- Expect the run to take a few minutes.\n- Nothing else in this bullet mentions time at all.");
  assert.equal(found.length, 1, "only the FIRST bullet promises a duration; joining both into one "
    + "paragraph would make an unrelated later bullet part of the same (unsourced) claim");
  assert.doesNotMatch(found[0].text, /Nothing else/,
    "the second bullet must not have been absorbed into the first bullet's paragraph");
});
