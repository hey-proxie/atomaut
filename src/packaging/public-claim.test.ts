/**
 * A number may appear in the public claim ONLY if a recorded gate output, or a dated measurement record it cites, contains it.
 * Where no gate has printed a figure yet, the claim says the figure is being re-measured, and that sentence is the honest state.
 * The claim never says "no false positives": that phrase is about the web, and what was measured is a corpus.
 * Only the latest gate entry is checked, the one reported() picks as current: older entries are archival and predate this rule.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { reported } from "../board-data.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";

const REPO = HOME_CHECKOUT;

/**
 * Every file that states the measured figure belongs in this list, because a copy left out is never checked; the file a stranger is told to copy matters most.
 * CLAUDE.md is not listed: it has no claim marker and is edited directly by its maintainers, so the figure rules would answer every edit to it.
 * No other CLAUDE.md figure is guarded here, and its calibration pair is compared with the README's in the test below.
 */
const CLAIM_FILES = ["README.md", "docs/try-it.md", "docs/github-action.md", "examples/workflow.yml"] as const;

function claimText(): string {
  return CLAIM_FILES.map(claimBlockIn).join("\n");
}

function claimBlockIn(file: string): string {
  const text = readFileSync(path.join(REPO, file), "utf8");
  const begin = text.indexOf("<!-- CLAIM:BEGIN");
  const end = text.indexOf("<!-- CLAIM:END");
  assert.ok(begin !== -1 && end > begin,
    `${file} has no CLAIM:BEGIN/CLAIM:END block, so nothing checks what the tool claims publicly there`);
  return text.slice(begin, end);
}

/** Every figure in the claim must appear in some gate's verbatim output, so this joins what every entry holds rather than trusting one file's shape. */
function recordedGateOutput(): string {
  return recordedGateEntries().join("\n");
}

/** Every recorded gate entry's own verbatim output, ONE STRING PER ENTRY -- never pre-joined. #1599: the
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

/** A MEASUREMENT RECORD a claim may cite instead of a gate entry (a11ign#4531, seen at the a11ign#4960 pin).
 *
 * The project replaced "under re-measurement" with the per-page capture time, dated and linked to
 * `docs/capture-cost.md`, a document that names each run and is itself headed "Measured <date>". A figure there
 * is sourced from a recorded measurement, which is what this file asks of every figure; what it does NOT accept
 * is a link to any page, so a record counts only when (1) the link resolves to a file that exists in the
 * project, and (2) that file's own opening lines say "Measured <ISO date>". The figure must then appear in the
 * record's text, so a figure the record does not hold is still refused (the controls below). */
const MEASURED_HEADING = /^Measured\s+\d{4}-\d{2}-\d{2}/m;

const readProjectFile = (rel: string): string | undefined =>
  existsSync(path.join(REPO, rel)) ? readFileSync(path.join(REPO, rel), "utf8") : undefined;

/**
 * The figures of `block` that no gate output and no record the block cites holds.
 * @param file the project file the block comes from, whose links resolve from its folder
 * @param block the claim text to check
 * @param gates the verbatim output of every recorded gate entry
 * @param read reads a project file by its path, or returns undefined when it is absent
 */
function unsourcedFigures(file: string, block: string, gates: string, read = readProjectFile): string[] {
  const records = citedMeasurementRecords(file, block, read).join("\n");
  const sourced = (n: string) => [gates, records].some((src) => src.includes(n) || src.includes(n.replace(/,/g, "")));
  return figuresIn(block).filter((n) => !sourced(n));
}

function citedMeasurementRecords(fromFile: string, text: string, read: (rel: string) => string | undefined): string[] {
  const dir = path.posix.dirname(fromFile);
  const records: string[] = [];
  for (const link of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
    const rel = path.posix.normalize(path.posix.join(dir, link[1]));
    const body = read(rel);
    if (body !== undefined && MEASURED_HEADING.test(body.split("\n").slice(0, 8).join("\n"))) records.push(body);
  }
  return records;
}

/**
 * Figures a reader would act on. Years and version-like tokens are not claims about measurement.
 * ISO dates are blanked first: a date is a claim about when, never about what was measured, and read as figures it would block the honest "under re-measurement since <date>".
 * @param text the claim text to scan
 */
function figuresIn(text: string): string[] {
  const body = text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  return [...new Set((body.match(/\b\d[\d,]*\b/g) ?? [])
    .filter((n) => !/^(19|20)\d\d$/.test(n.replace(/,/g, ""))))];
}

/** #1604: these subtests read a11ign's own public claim block, README, CLAUDE.md and docs/board/reported records (docs/project-tree-dependency.md, row 1604). The fixture project carries none of them, so they skip there and run wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture has no public claim block, README claim or recorded gate entries: these assert a11ign's own published measurements, which only the a11ign checkout carries";

test("every figure in the public claim is sourceable from a recorded gate result", { skip: SKIP_FIXTURE }, () => {
  const gates = recordedGateOutput();
  const unsourced = [...new Set(CLAIM_FILES.flatMap((file) => unsourcedFigures(file, claimBlockIn(file), gates)))];

  const offending = unsourced;

  assert.deepEqual(offending, [],
    "these figures are in the public claim and in no recorded gate output, so nothing keeps them true: "
    + `${offending.join(", ")}. Record the gate's verbatim output in docs/board/reported/, or take `
    + "the figure out of the claim and say it is being re-measured.");
});

test("a cited measurement record sources a figure only when it exists, is headed 'Measured <date>' and holds the figure", () => {
  const files: Record<string, string> = {
    "docs/cost.md": "# Cost\n\nMeasured 2026-09-24 for #2271.\n\none capture took 105 s to 460 s\n",
    "docs/essay.md": "# An essay\n\nabout 105 s to 460 s, trust me\n",
  };
  const read = (rel: string) => files[rel];
  const sentence = (target: string, figure: string) => `took ${figure} s ([cost](${target}))`;
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/cost.md", "105"), "", read), []);
  assert.deepEqual(unsourcedFigures("docs/try-it.md", sentence("./cost.md", "460"), "", read), []);
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/cost.md", "999"), "", read), ["999"]);
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/essay.md", "105"), "", read), ["105"]);
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/gone.md", "105"), "", read), ["105"]);
});

test("the live claim cites a measurement record where the project says it did (the control that the source above is read)", { skip: SKIP_FIXTURE }, () => {
  const block = claimBlockIn("docs/try-it.md");
  assert.ok(citedMeasurementRecords("docs/try-it.md", block, readProjectFile).length > 0,
    "docs/try-it.md's claim block no longer cites a 'Measured <date>' record, so this control has nothing to read");
});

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

  // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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
function assertReadingCopies(copies: { readme: string; claude: string; record: string }): void {
  const anchor = readingPairsIn(copies.readme);
  assert.ok(anchor.length <= 1,
    `README's claim block states the calibration reading ${anchor.length} times (${anchor.join(" | ")}), so `
    + "there is no single reading for CLAUDE.md and the record to be compared with");
  if (anchor.length === 0) {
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

function readingPairsIn(text: string): string[] {
  return [...text.matchAll(READING_PAIR)]
    .map(([, wrong, referred]) => `${wrong.replace(/,/g, "")} asserted wrongly, ${referred.replace(/,/g, "")} referred`);
}

test("the calibration reading is the same pair in README, CLAUDE.md and the record", { skip: SKIP_FIXTURE }, () => {
  assertReadingCopies({
    readme: claimBlockIn("README.md"),
    claude: readFileSync(path.join(REPO, "CLAUDE.md"), "utf8"),
    record: recordReadingSection(),
  });
});

test("PROOF (#2451): editing the pair in any ONE of the three files turns the comparison red, and only then", () => {
  const pair = (wrong: number, referred: number, sep = " ") =>
    `**${wrong} criteria asserted wrongly,${sep}${referred} referred**`;
  const copies = (over: Partial<Record<"readme" | "claude" | "record", string>> = {}) => ({
    readme: `On our own corpus ... Measured 2026-09-24 ...: ${pair(0, 395)}. The 2026-08-24 figure is superseded: 0 asserted wrongly, 180 referred.`,
    claude: `Measured 2026-09-24 on the calibration set at protocol 21: ${pair(0, 395)} -- a reading at a moment.`,
    record: `${pair(0, 395, "\n")}.\n\n**Superseded readings.** 2026-09-14: 0 asserted wrongly, 422 referred.`,
    ...over,
  });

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

/**
 * A claim is a result over a denominator (an outcome word beside a figure) or a numeric transition (an arrow between two figures), and nothing else is matched, since a guard on every digit would be switched off.
 * A discovered sentence passes only if every figure in it is sourceable from a recorded gate, or it is classified with a reason; sitting outside a block never excuses it.
 */
const OUTCOME =
  /\b(false positives?|false negatives?|true positives?|asserted wrongly|conformant records?|conformant pages?)\b/i;
const FIGURE = /\b(zero|no|\d[\d,]*)\b/i;
const NUMERIC_TRANSITION = /\d[\d,]*\s*(?:→|->)\s*\d[\d,]*/;

/**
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

/**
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

/**
 * The scan covers the whole file, not only the claim block, since a figure outside the block is still a public claim.
 * @param file the project file to scan, relative to the repository root
 */
function assertMeasuredClaimSourced(file: string): void {
  const entries = recordedGateEntries();
  const discovered = claimLikeLinesOutsideBlocks(file);
  const offenders = discovered
    .filter(({ text }) => !Object.keys(NOT_A_MEASURED_CLAIM).some((key) => text.includes(key)))
    .filter(({ text }) => {
      const hints = outcomeHintsIn(text);
      return figuresIn(text).some((n) => !figureSourcedByPhrase(n.replace(/,/g, ""), hints, entries));
    })
    .map(({ line, text }) => `  ${file}:${line}  ${text.slice(0, 90)}`);

  assert.deepEqual(offenders, [],
    "these sentences read as a measured result, sit OUTSIDE the claim block, and carry a figure no "
    + "recorded gate ENTRY prints beside the outcome word this sentence uses it for (a figure found only "
    + "by coincidence -- a hash, a timestamp, an unrelated entry's own count -- no longer counts):\n"
    + offenders.join("\n")
    + "\n\nThe claim block is not the boundary of what a reader acts on. Either source the figure from a "
    + "recorded gate in docs/board/reported/, move the sentence inside the block, or classify it in "
    + "NOT_A_MEASURED_CLAIM with a reason.");
}

/**
 * Sentences outside every claim block that read as a measured result.
 * @param file the project file to read, relative to the repository root
 */
function claimLikeLinesOutsideBlocks(file: string): { line: number; text: string }[] {
  const src = readFileSync(path.join(REPO, file), "utf8");
  const begin = src.indexOf("<!-- CLAIM:BEGIN");
  const end = src.indexOf("CLAIM:END");
  const found: { line: number; text: string }[] = [];
  let offset = 0;
  src.split("\n").forEach((text, index) => {
    const at = offset;
    offset += text.length + 1;
    const isInsideBlock = begin >= 0 && end > begin && at > begin && at < end;
    if (isInsideBlock) return;
    const isMeasuredClaim = (OUTCOME.test(text) && FIGURE.test(text)) || NUMERIC_TRANSITION.test(text);
    if (isMeasuredClaim) found.push({ line: index + 1, text: text.trim() });
  });
  return found;
}

/**
 * True if SOME recorded gate entry contains this figure as its own token AND, in that same entry, at least one of the sentence's own outcome words -- the two facts have to come from the same run, not merely from the same multi-megabyte pile of everything ever recorded.
 * @param digits the figure's digits, with no thousands separators
 * @param hints the outcome words the sentence uses beside the figure
 * @param entries each recorded gate entry's verbatim output, one string per entry
 */
function figureSourcedByPhrase(digits: string, hints: RegExp[], entries: string[]): boolean {
  if (hints.length === 0) return false;
  const token = figureToken(digits);
  return entries.some((entry) => token.test(entry) && hints.some((hint) => hint.test(entry)));
}

/**
 * A figure token, bounded so it cannot match as a FRAGMENT of a longer number, a hash, or a timestamp -- `41` must not match inside `41c41` or `2026-09-08T17:17:14Z`'s digits either side of it.
 * @param digits the figure's digits, with no thousands separators
 */
function figureToken(digits: string): RegExp {
  return new RegExp(`(?<![\\w.])${digits}(?![\\w.])`);
}

/**
 * Which of `OUTCOME_HINTS` a claim-like sentence actually uses -- only those are asked of a gate entry, so a figure is never sourced by a hint the sentence never made.
 * @param text the claim-like sentence
 */
function outcomeHintsIn(text: string): RegExp[] {
  return OUTCOME_HINTS.filter((hint) => hint.test(text));
}

test("every claim-like sentence OUTSIDE the block is sourceable, or classified with a reason", { skip: SKIP_FIXTURE }, () => {
  const discovered = CLAIM_FILES.flatMap((file) => claimLikeLinesOutsideBlocks(file));
  assert.ok(discovered.length >= 9,
    `only ${discovered.length} claim-like sentence(s) found outside the block across ${CLAIM_FILES.length} `
    + "file(s); the scan is broken, not the docs suddenly free of measurement prose");

  for (const file of CLAIM_FILES) assertMeasuredClaimSourced(file);
});

test("every classification still matches a real sentence, so none excuses a problem that moved", { skip: SKIP_FIXTURE }, () => {
  const text = CLAIM_FILES
    .flatMap((file) => claimLikeLinesOutsideBlocks(file).map((claimLine) => claimLine.text))
    .join("\n");
  for (const [key, reason] of Object.entries(NOT_A_MEASURED_CLAIM)) {
    assert.ok(reason.length > 40, `NOT_A_MEASURED_CLAIM["${key}"] needs a real reason, not a placeholder`);
    assert.ok(text.includes(key),
      `NOT_A_MEASURED_CLAIM["${key}"] no longer matches any discovered sentence -- the prose was edited `
      + "or the scan drifted. Delete the entry, or re-check the signature.");
  }
});

test("PROOF (#1599 M3/M4): a figure is sourced by co-occurring with its outcome word in ONE gate entry, "
  + "not by digits found anywhere across every entry", () => {
  const entryA = "run A: 18 commits on the PR, 4 recorded refusal(s), never captured";
  const entryB = "run B: floor 0.6557  scored 44  conformant 41  asserted-wrongly 0  referred 422";
  const entries = [entryA, entryB];
  const sourced = (n: string, text: string) => figureSourcedByPhrase(n, outcomeHintsIn(text), entries);

  const real = "Measured ... 41 conformant real pages ...: 0 criteria asserted wrongly, 422 referred.";
  for (const n of ["41", "0", "422"]) {
    assert.ok(sourced(n, real), `${n} sits beside its outcome word in entry B and must be sourced`);
  }

  const restored = "Measured on 18 real pages … 0 criteria asserted wrongly, 4 referred.";
  assert.equal(sourced("18", restored), false,
    "18 sits only in entry A, never beside 'real pages' -- coincidence must not source it");
  assert.equal(sourced("4", restored), false,
    "4 sits only in entry A, never beside 'referred' -- coincidence must not source it");

  const oldRuleJoinedCorpus = entries.join("\n");
  assert.ok(["18", "4"].every((n) => oldRuleJoinedCorpus.includes(n)),
    "this fixture only proves the row's point if 18 and 4 really are present by coincidence in the "
    + "corpus -- if this stops being true the fixture needs new numbers, not a passing test");
});

test("PROOF: prose with a number and no outcome is NOT matched, or the guard gets switched off", () => {
  assert.equal(OUTCOME.test("It is ~100 lines and about a second, but it pulls half a gigabyte."), false);
  assert.equal(OUTCOME.test("Measured on 18 real pages; the capture took 12.4 seconds."), false,
    "a figure with a unit is not a claim about findings");
  assert.ok(OUTCOME.test("zero false positives across 1,183 conformant records"),
    "and the sentence this row is about must still match, or the guard covers nothing");
});

test("PROOF: a numeric transition matches with no OUTCOME word, and a version-like number does not", () => {
  assert.ok(NUMERIC_TRANSITION.test("headings went 5 → 0, links 6 → 1, graphics 1 → 0."),
    "the sentence this row is about must match, or the guard still cannot see it");
  assert.ok(NUMERIC_TRANSITION.test("throughput rose from 36.7 -> 12.4 s"), "the ASCII arrow form too");
  assert.equal(NUMERIC_TRANSITION.test("capture -> axe -> judge -> report"), false,
    "a pipeline diagram with no digits either side of an arrow is not a measured transition");
  assert.equal(NUMERIC_TRANSITION.test("Perceive → Navigate → Interact"), false,
    "words joined by an arrow are not a transition just because the arrow this repo also uses appears");
});


test("every file carrying a CLAIM block is IN the list, so one cannot be added unguarded", { skip: SKIP_FIXTURE }, () => {
  const roots = ["README.md", ...walkDocs()];
  const carrying = roots.filter((file) =>
    readFileSync(path.join(REPO, file), "utf8").includes("<!-- CLAIM:BEGIN"));
  assert.ok(carrying.length >= 3,
    `only ${carrying.length} file(s) carry a CLAIM block; the scan is broken, not the claims withdrawn`);

  const unlisted = carrying.filter((file) => !(CLAIM_FILES as readonly string[]).includes(file));
  assert.deepEqual(unlisted, [],
    "these files carry a CLAIM:BEGIN block and are not in CLAIM_FILES, so nothing checks their figures:\n"
    + unlisted.map((f) => `  ${f}`).join("\n")
    + "\n\nA claim block that nothing reads is worse than none: it looks guarded.");
});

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
    .filter(({ text }) => !Object.keys(NOT_A_DURATION_CLAIM).some((key) => text.includes(key)))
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
function durationClaimParagraphsOutsideBlocks(file: string): { line: number; text: string }[] {
  return durationClaimParagraphsIn(readFileSync(path.join(REPO, file), "utf8"));
}

/**
 * The pure half of `durationClaimParagraphsOutsideBlocks`, so the paragraph logic is testable on synthetic text.
 * A paragraph straddling the claim block is never outside it, and a markdown list has no blank line between items, so each list item starts its own paragraph.
 * @param src the whole text of one project file
 */
function durationClaimParagraphsIn(src: string): { line: number; text: string }[] {
  const lines = src.split("\n");
  const found: { line: number; text: string }[] = [];
  let inClaimBlock = false;
  let para: string[] = [];
  let paraStartLine = 1;
  let paraTouchedBlock = false;
  const flush = () => {
    if (para.length > 0 && !paraTouchedBlock) {
      const text = para.join(" ");
      if (DURATION_PROMISE.test(text) && DURATION_UNIT.test(text)) {
        found.push({ line: paraStartLine, text });
      }
    }
    para = [];
    paraTouchedBlock = false;
  };
  const LIST_ITEM = /^(?:[-*]|\d+\.)\s/;
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (line.includes("CLAIM:BEGIN")) inClaimBlock = true;
    if (inClaimBlock) paraTouchedBlock = true;
    if (line.includes("CLAIM:END")) inClaimBlock = false;
    if (line === "") {
      flush();
      return;
    }
    if (LIST_ITEM.test(line)) flush();
    if (para.length === 0) paraStartLine = index + 1;
    para.push(line);
  });
  flush();
  return found;
}

test("every time/duration promise outside the claim block is sourced, disclosed, or classified", { skip: SKIP_FIXTURE }, () => {
  for (const file of CLAIM_FILES) assertDurationClaimSourced(file);
});

test("PROOF: a dated duration promise is sourced only by a record that exists, and an undated one is not", () => {
  const read = (rel: string) => (rel === "docs/cost.md" ? "Measured 2026-09-24 at protocol 21.\n" : undefined);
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

/**
 * Every markdown file under `docs/`, which with the README is the surface a stranger is sent to.
 * @param dir the folder to walk, relative to the repository root
 */
function walkDocs(dir = "docs"): string[] {
  return readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walkDocs(rel);
    return entry.name.endsWith(".md") ? [rel] : [];
  });
}
