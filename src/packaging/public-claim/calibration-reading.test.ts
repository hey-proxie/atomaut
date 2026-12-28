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

import type { CalibrationReadingCopies } from "./calibration-reading.types.ts";
import { claimBlockIn, REPO, SKIP_FIXTURE } from "./claim-fixture.ts";

/**
 * The README's copy is the anchor: CLAUDE.md and the record are compared to it, not to a literal, since a literal would enforce staleness.
 * Only the "criteria asserted wrongly" phrasing is the current reading, because a superseded quote says "asserted wrongly" without "criteria".
 * The pattern spans line breaks, since all three files hard-wrap.
 */
const READING_PAIR = /\b(\d[\d,]*)\s+criteria\s+asserted\s+wrongly,\s+(\d[\d,]*)\s+referred\b/g;
const RECORD_READING_HEADING = "## What ASSERTED versus REFERRED was measured at";

/**
 * Reads only the current-reading section: an archived copy of older wording elsewhere in the record is dated in its own text and must stay unread.
 */
function recordReadingSection(): string {
  const text = readFileSync(path.join(REPO, "docs/operational-lessons.md"), "utf8");
  const begin = text.indexOf(`\n${RECORD_READING_HEADING}\n`);
  assert.ok(begin !== -1,
    `docs/operational-lessons.md has no "${RECORD_READING_HEADING}" section, so the record's copy of the `
    + "calibration reading is not being compared with anything (CLAUDE.md links to that heading)");
  const next = text.indexOf("\n## ", begin + 1);
  return text.slice(begin, next === -1 ? undefined : next);
}

/**
 * Withdrawn is the one honest way for the README to state no pair, and it must say so, or an edit that blinds the pattern would pass both comparisons on nothing.
 * @param copies the calibration reading as each of the three files states it
 * @param copies.readme the calibration reading as README's claim block states it
 * @param copies.claude the calibration reading as CLAUDE.md states it
 * @param copies.record the calibration reading as the record's current-reading section states it
 */
function assertReadingCopies(copies: CalibrationReadingCopies): void {
  const anchor = readingPairsIn(copies.readme);
  assert.ok(anchor.length <= 1,
    `README's claim block states the calibration reading ${anchor.length} times (${anchor.join(" | ")}), so `
    + "there is no single reading for CLAUDE.md and the record to be compared with");
  if (anchor.length === 0) {
    assertReadingWithdrawn(copies.readme, copies.claude, copies.record);
    return;
  }
  assert.deepEqual(readingPairsIn(copies.claude), anchor,
    `CLAUDE.md's calibration reading is not README's (${anchor[0]}). Move it in the same change that moved `
    + "the README's; the README's is the one a recorded gate sources.");
  assert.ok(readingPairsIn(copies.record).includes(anchor[0]),
    `docs/operational-lessons.md's "${RECORD_READING_HEADING}" section does not state README's calibration `
    + `reading (${anchor[0]}) as its current one. Move it in the same change that moved the README's.`);
}

function assertReadingWithdrawn(readme: string, claude: string, record: string): void {
  assert.match(readme, /under\s+re-measurement\b/i,
    "README's claim block states no `N criteria asserted wrongly, M referred` pair and does not say it is "
    + "under re-measurement, so this guard can no longer see the reading it exists to compare");
  assert.deepEqual([readingPairsIn(claude), readingPairsIn(record)], [[], []],
    "README's claim block has withdrawn the calibration reading, but CLAUDE.md or "
    + "docs/operational-lessons.md still states one -- the stale claim, wearing a file nobody scans");
}

function readingPairsIn(text: string): string[] {
  return text.matchAll(READING_PAIR)
    .map(([, wrong, referred]) => `${wrong.replaceAll(',', "")} asserted wrongly, ${referred.replaceAll(',', "")} referred`).toArray();
}

test("the calibration reading is the same pair in README, CLAUDE.md and the record", { skip: SKIP_FIXTURE }, () => {
  assertReadingCopies({
    readme: claimBlockIn("README.md"),
    claude: readFileSync(path.join(REPO, "CLAUDE.md"), "utf8"),
    record: recordReadingSection(),
  });
});

const pair = (wrong: number, referred: number, separator = " ") =>
  `**${wrong} criteria asserted wrongly,${separator}${referred} referred**`;

const copies = (over: Partial<Record<"readme" | "claude" | "record", string>> = {}) => ({
  readme: `On our own corpus ... Measured 2026-09-24 ...: ${pair(0, 395)}. The 2026-08-24 figure is superseded: 0 asserted wrongly, 180 referred.`,
  claude: `Measured 2026-09-24 on the calibration set at protocol 21: ${pair(0, 395)} -- a reading at a moment.`,
  record: `${pair(0, 395, "\n")}.\n\n**Superseded readings.** 2026-09-14: 0 asserted wrongly, 422 referred.`,
  ...over,
});

test("PROOF (#2451): editing the pair in any ONE of the three files turns the comparison red, and only then", () => {
  assert.doesNotThrow(() => assertReadingCopies(copies()));

  assert.throws(() => assertReadingCopies(copies({ claude: pair(0, 394) })), /CLAUDE\.md/);
  assert.throws(() => assertReadingCopies(copies({ record: pair(0, 394, "\n") })), /operational-lessons\.md/);
  assert.throws(() => assertReadingCopies(copies({ readme: pair(0, 394) })), /CLAUDE\.md/);
  assert.throws(() => assertReadingCopies(copies({ claude: pair(1, 395) })), /CLAUDE\.md/);
  assert.throws(() => assertReadingCopies(copies({ record: "0 asserted wrongly, 395 referred" })),
    /operational-lessons\.md/);
});

test("PROOF (#2451): a withdrawn README reading must be withdrawn everywhere, and a blinded regex is refused", () => {
  const withdrawn = "The reading is under re-measurement since 2026-09-25.";
  assert.doesNotThrow(() => assertReadingCopies({ readme: withdrawn, claude: "no pair", record: "no pair" }));
  assert.throws(() => assertReadingCopies(
    { readme: withdrawn, claude: "**0 criteria asserted wrongly, 395 referred**", record: "no pair" }),
    /withdrawn/);
  assert.throws(() => assertReadingCopies(
    { readme: "0 asserted wrongly, 395 referred", claude: "no pair", record: "no pair" }), /can no longer see/);
  assert.throws(() => assertReadingCopies({
    readme: "0 criteria asserted wrongly, 395 referred; 0 criteria asserted wrongly, 180 referred",
    claude: "", record: "" }), /states the calibration reading 2 times/);
});
