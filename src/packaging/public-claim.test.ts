import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
// REUSED, NOT RE-DERIVED. `reported()` already picks the single most-recently-recorded gate entry --
// the same one `board-data.ts`'s own consumers (the daily report, the weekly document) treat as the
// current status. A second re-implementation of "which entry is current" here would be the fact-stated-
// twice shape this repo keeps paying for.
import { reported } from "../board-data.ts";
import {
  CLAIM_FILES, DATE_RANGE, NOT_A_MEASURED_CLAIM, NUMERIC_TRANSITION, OUTCOME, REAL_PAGE_RESULT,
  REPO, SKIP_FIXTURE, assertDenominators, assertReadingCopies, assertRealPageAsOfDate,
  citedMeasurementRecords, claimBlockIn, claimText, readProjectFile, recordReadingSection,
  recordedGateOutput, unsourcedFigures,
} from "./public-claim.test.support-1.ts";
import {
  DURATION_PROMISE, DURATION_UNIT, NOT_A_DURATION_CLAIM, UNDER_REMEASUREMENT,
  assertDurationClaimSourced, assertMeasuredClaimSourced, citesMeasurementRecord,
  claimLikeLinesOutsideBlocks, durationClaimParagraphsIn, durationClaimParagraphsOutsideBlocks,
  figureSourcedByPhrase, outcomeHintsIn, walkDocs,
} from "./public-claim.test.support-2.ts";

/* #1599 done-when 2: CLAUDE.md IS STILL NOT SCANNED BY THE CLAIM MACHINERY, and #2451 is what now guards
 * the one figure it carries that a stranger-facing claim also carries. #1599's reason stands: CLAUDE.md
 * has no `<!-- CLAIM:BEGIN -->` marker and is not the surface `CLAIM_FILES`'s comment above is about -- it
 * is read by an agent working ON the repo, not a stranger deciding whether to trust the tool, and it is
 * edited directly, same-day, by whoever is maintaining it. Holding it to the figure-sourcing and
 * denominator checks would make every such edit answer to rules written for the README, and turning the
 * scan on it (tried under #1599) caught a stale "0 false positives across 1,183 conformant records" that
 * was a wrong figure, not a misclassified one.
 *
 * WHAT #2451 CHANGED, AND WHY THAT DOES NOT OVERRIDE THE ABOVE. The `N criteria asserted wrongly, M
 * referred` pair is stated in THREE files (README's claim block, CLAUDE.md, and the record's current-
 * reading section in docs/operational-lessons.md) and nothing compared the copies: reviewer-2 changed only
 * CLAUDE.md to `394 referred` on #2418 and every guard stayed green. The test "the calibration reading
 * is the same pair in all three files" pins ONLY that pair, and pins it to the README's copy -- the one
 * the sourcing test above already ties to a recorded gate. CLAUDE.md gains no marker and no other rule;
 * a same-day edit that leaves the pair alone is untouched. A same-day edit that MOVES it fails naming the
 * file, which is the cost intended: the number is a reading at a moment (CLAUDE.md says so itself) and a
 * copy that lags it is the stale claim. The author of the change that moves the README's pair moves the
 * other two in the same PR -- the test derives the number, so it needs no one's permission.
 *
 * WHAT STILL GUARDS THE REST OF CLAUDE.md: `asserting-subtypes.test.ts`'s "CLAUDE.md's counts match the
 * artefacts" pins its RULE-OWNERSHIP figures against `rule-ownership.json`. No other CLAUDE.md figure is
 * guarded. */

test("every figure in the public claim is sourceable from a recorded gate result", { skip: SKIP_FIXTURE }, () => {
  const gates = recordedGateOutput();
  const unsourced = [...new Set(CLAIM_FILES.flatMap((file) => unsourcedFigures(file, claimBlockIn(file), gates)))];

  // THERE IS NO EXEMPTION, and the one there used to be is why this comment is long.
  //
  // `DECLARED` held "1,398" -- the corpus figure -- on the reasoning that it "is cited three times in the
  // project's own record and has never disagreed with itself". On 2026-09-06 it disagreed with itself:
  // `promote:gated` printed 1,405. So the premise the exemption rested on was gone, and what the
  // exemption then did was keep a stale number in the public claim while this test reported green --
  // the vacuous guard this file was written to prevent, arriving through the exception rather than
  // through the check.
  //
  // An exemption whose premise has moved reads exactly like an exemption that still applies. The figure
  // is now sourceable from a recorded gate, which is what the rest of this test asks of every other
  // number, so it no longer needs one.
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
  // POSITIVE CONTROL: the record the project cites does source its figures, from a block in a sibling directory.
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/cost.md", "105"), "", read), []);
  assert.deepEqual(unsourcedFigures("docs/try-it.md", sentence("./cost.md", "460"), "", read), []);
  // A figure the record does not hold is refused, a record with no 'Measured <date>' heading is no record, and
  // a link that resolves to nothing is no record: each is the way the new source would turn vacuous.
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/cost.md", "999"), "", read), ["999"]);
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/essay.md", "105"), "", read), ["105"]);
  assert.deepEqual(unsourcedFigures("README.md", sentence("./docs/gone.md", "105"), "", read), ["105"]);
});

test("the live claim cites a measurement record where the project says it did (the control that the source above is read)", { skip: SKIP_FIXTURE }, () => {
  // `docs/try-it.md` carries 105 and 460 sourced only by `docs/capture-cost.md`; if that link or the record's
  // heading goes, the figures fall back to the gate entries and the sourcing test above is the one that fails.
  const block = claimBlockIn("docs/try-it.md");
  assert.ok(citedMeasurementRecords("docs/try-it.md", block, readProjectFile).length > 0,
    "docs/try-it.md's claim block no longer cites a 'Measured <date>' record, so this control has nothing to read");
});

test("the claim never says 'no false positives'", { skip: SKIP_FIXTURE }, () => {
  // Ruled by the chief executive 2026-09-06: that phrase claims something about the WEB, and what was
  // measured is a corpus. The denominator is part of the claim.
  assert.doesNotMatch(claimText(), /no false positives/i,
    "the claim must state what was measured and on what, never the unbounded phrase");
});

test("every population the claim mentions carries the denominator it was measured on", { skip: SKIP_FIXTURE }, () => {
  // Per FILE, not over the concatenation: a denominator present in the README and missing from
  // try-it.md must fail, and a joined string cannot see that.
  for (const file of CLAIM_FILES) assertDenominators(claimBlockIn(file), file);
});

test("the most recently recorded gate entry keeps the capture spread it printed, if it states a real-page result", () => {
  // Scoped to the LATEST entry only, matching `reported()`'s own selection -- that is the one entry
  // anything downstream (the board document's risk line, this file's own figure-sourcing) ever treats as
  // CURRENT. An older entry sitting further back in the array already carries whatever it carried before
  // this row existed and is archival evidence, not a live claim; checking it would be checking something
  // nothing downstream reads, and would hold pre-existing recordings to a rule written after them.
  const { latestGate } = reported();
  if (!latestGate || !REAL_PAGE_RESULT.test(latestGate.output ?? "")) return;

  // THE DATE RANGE IS THE AGE STATEMENT. THE HOUR LINE IS A JUDGEMENT ABOUT THE AGE, AND IT IS
  // CONDITIONAL -- corrected 2026-09-07, after this assertion refused a healthy run.
  //
  // `real-page-freshness.mjs:50,91` emits `*** N hour(s) between the oldest and newest` only when
  // `spreadMs > ROLE_SPREAD_WARN_MS` (six hours). #82's refresh brought the spread to 1h 07m, so the
  // gate correctly printed no such line -- and requiring it unconditionally meant this test PASSED on
  // the 298-hour mixed-population run it was written about and REFUSED the one-hour uniform one that
  // fixed it. **Strictest about exactly the runs needing no scrutiny**, and it would have accepted every
  // edition since the corpus went mixed.
  //
  // That is the same shape as `realPageCaptureAge` one file along, fixed in the same change: a reader
  // keyed on a WARNING goes silent when the news is good. So the requirement is the date range, which is
  // printed unconditionally, is more precise than the derived hours, and is what #128's property
  // actually asks for -- "a real-page figure states its age beside it". The hour line is welcome when
  // present and cannot be required, because its absence is good news.
  assert.ok(DATE_RANGE.test(latestGate.output),
    "the most recently recorded gate entry states a real-page result and has been trimmed past the date "
    + "range the gate itself printed, so a figure quoted from it later cannot say as of when (#128): "
    + `${latestGate.command}`);
});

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
  // CONTROL: #1630's actual, undamaged sentence.
  assert.doesNotThrow(() => assertRealPageAsOfDate(
    "Measured 2026-09-14 on the 41 conformant real pages of the calibration set at the shipped floor "
    + "(run 2f9c51aa): 0 criteria asserted wrongly, 422 referred.", "synthetic"));

  // MUTATION: the exact reproduction the row's Evidence/Open-check describe -- the date dropped, nothing
  // else changed. Before this row, all three Acceptance files stayed green on this text.
  assert.throws(() => assertRealPageAsOfDate(
    "Measured on the 41 conformant real pages of the calibration set at the shipped floor (run 2f9c51aa): "
    + "0 criteria asserted wrongly, 422 referred.", "synthetic"),
    /on the N conformant real pages of/,
    "#1630's sentence with its date dropped must be caught -- this is the exact regression #1652 exists "
    + "to close");
});

test("PROOF (#1652): a date belonging to a DIFFERENT figure elsewhere in the block does not excuse this "
  + "figure's own missing date", () => {
  // Same shape as README.md's real block: the 41-page figure's date is dropped, but the paragraph still
  // carries the SUPERSEDED product-path figure's own date a sentence later. A check that asked only
  // "does some date appear anywhere in this claim" would read this as dated -- #1599 M2's lesson, applied
  // to this new shape rather than re-learned by it.
  assert.throws(() => assertRealPageAsOfDate(
    "Measured on the 41 conformant real pages of the calibration set: 0 criteria asserted wrongly, 422 "
    + "referred. The 2026-08-24 18-page product-path figure is superseded: re-derived on the 17 of those "
    + "pages still in the corpus, 0 asserted wrongly, 180 referred.", "synthetic"),
    /on the N conformant real pages of/,
    "the 2026-08-24 date belongs to a different, superseded figure and must not source this one");
});

test("PROOF (#1599 M2): a stale figure quoted beside an undated withdrawal does not excuse the missing date", () => {
  // The bug this closes: the POPULATIONS loop below `continue`s the moment its figure regex matches
  // ANYWHERE in the block, so a historical number sitting near a dateless "under re-measurement." made the
  // whole population read as "stated", and the missing date was never asked for.
  assert.throws(() => assertDenominators(
    "84 conformant records the tool asserted no failures on. The real-page figure is under re-measurement. "
    + "The 2026-08-24 figure was 18 conformant real pages, 0 asserted wrongly, 4 referred.",
    "synthetic"),
    /under re-measurement/,
    "a dateless 'under re-measurement.' must fail even with an old real-page figure quoted right beside it");

  // The fix does not fire on a genuinely dated withdrawal, historical figure and all -- this is the shape
  // README.md and docs/try-it.md actually use today.
  assert.doesNotThrow(() => assertDenominators(
    "84 conformant records the tool asserted no failures on. The real-page figure is under re-measurement "
    + "since 2026-09-14. The 2026-08-24 figure was 18 conformant real pages, 0 asserted wrongly, 4 "
    + "referred.",
    "synthetic"));
});

test("the claim block is reachable from the README a stranger opens", { skip: SKIP_FIXTURE }, () => {
  // A guard over a block nobody renders is a guard over nothing.
  const readme = readFileSync(path.join(REPO, "README.md"), "utf8");
  assert.match(readme, /## What this tool claims, with the number it was measured on/,
    "the claim must be a section of the README, not a hidden comment block");
});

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
    // The record wraps mid-pair, and quotes superseded readings WITHOUT "criteria" in the same section.
    record: `${pair(0, 395, "\n")}.\n\n**Superseded readings.** 2026-09-14: 0 asserted wrongly, 422 referred.`,
    ...over,
  });

  // CONTROL: the undamaged three, wrapped record copy and superseded readings included.
  assert.doesNotThrow(() => assertReadingCopies(copies()));

  // MUTATION, once per file -- the same edit reviewer-2 made to CLAUDE.md alone on #2418 (395 -> 394).
  assert.throws(() => assertReadingCopies(copies({ claude: pair(0, 394) })), /CLAUDE\.md/);
  assert.throws(() => assertReadingCopies(copies({ record: pair(0, 394, "\n") })), /operational-lessons\.md/);
  assert.throws(() => assertReadingCopies(copies({ readme: pair(0, 394) })), /CLAUDE\.md/);
  // The other half of the pair, and a superseded quote is not a substitute for the current reading.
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
  // README rephrased so the pair is not recognised and nothing says withdrawn: the guard must not go quiet.
  assert.throws(() => assertReadingCopies(
    { readme: "0 asserted wrongly, 395 referred", claude: "no pair", record: "no pair" }), /can no longer see/);
  assert.throws(() => assertReadingCopies({
    readme: "0 criteria asserted wrongly, 395 referred; 0 criteria asserted wrongly, 180 referred",
    claude: "", record: "" }), /states the calibration reading 2 times/);
});

/* *
 * THE GUARD COVERED A BLOCK, NOT A FILE — and README.md stated the measurement four hundred lines
 * above its own guarded block, with a figure no gate has ever printed.
 *
 *   line  18  **zero false positives across 1,183 conformant records**      <- unguarded, unsourceable
 *   line 499  On our own corpus of 1,405 conformant records ...             <- inside CLAIM:BEGIN/END
 *
 * One file, one measurement, two numbers, and only the lower one was checked. `claimBlockIn()` slices
 * between the markers, so everything outside them is invisible BY CONSTRUCTION: the guard was not
 * failing, it was answering a narrower question than its name suggests. The guarded sentence is also the
 * one almost nobody scrolls to, while line 18 is where a first reader meets the claim.
 *
 * `docs/try-it.md` was this defect across two FILES and was fixed by listing the files. This is the same
 * defect INSIDE one file, and listing files cannot fix it.
 *
 * ## What counts as a claim, and why the signature is narrow
 *
 * A guard that fired on every sentence containing a digit would be switched off within a week, and the
 * row that asked for this said so. So there are TWO signatures, both narrow: a RESULT OVER A DENOMINATOR
 * — an outcome word (`false positives`, `true positives`, `asserted wrongly`, `conformant records`) in the
 * same sentence as a figure — or a NUMERIC TRANSITION, a before-and-after pair joined by an arrow
 * (`headings went 5 → 0`). Prose that merely mentions a number is not matched at all; prose that reads
 * like a claim IS matched, and is then classified rather than silently excused, because "nothing
 * distinguishes a measured public claim from prose that reads like one" is the row's actual finding.
 *
 * THE TRANSITION SIGNATURE IS #338: `docs/try-it.md:73` — "headings went 5 → 0, links 6 → 1, graphics
 * 1 → 0" — carries none of the OUTCOME words above, so the first signature alone could never see it, and
 * it is the single interpretive instruction that tells a first reader whether a thin report means their
 * page is fine or their run was swallowed by a consent overlay. An arrow between two figures is narrow on
 * purpose: checked against every CLAIM_FILES today, it matches ONLY this sentence — a version number, a
 * WCAG criterion, a line count and a CLI flag never take this shape, because none of them is a recorded
 * before-and-after.
 *
 * A discovered sentence passes if EITHER every figure in it is sourceable from a recorded gate, OR it is
 * classified below with a reason. Nothing passes by being outside a block.
 */

test("every claim-like sentence OUTSIDE the block is sourceable, or classified with a reason", { skip: SKIP_FIXTURE }, () => {
  // A signature this specific finding NOTHING would mean the scan broke, not that the docs are suddenly
  // clean of measurement prose -- twelve matched by hand in README.md alone during this unit's original
  // survey, plus try-it.md:73 once #338 taught the scan the numeric-transition shape.
  const discovered = CLAIM_FILES.flatMap((file) => claimLikeLinesOutsideBlocks(file));
  assert.ok(discovered.length >= 9,
    `only ${discovered.length} claim-like sentence(s) found outside the block across ${CLAIM_FILES.length} `
    + "file(s); the scan is broken, not the docs suddenly free of measurement prose");

  for (const file of CLAIM_FILES) assertMeasuredClaimSourced(file);
});

test("every classification still matches a real sentence, so none excuses a problem that moved", { skip: SKIP_FIXTURE }, () => {
  // The vacuity guard. An entry keyed on text that no longer appears excuses nothing while making the
  // list look like coverage -- and this file's own history is the argument: an exemption held "1,398" on
  // a premise that later stopped being true, and kept a stale number in the public claim while the test
  // reported green.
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
  // Two synthetic entries, standing in for `docs/board/reported/gates/*.json`. Entry A never mentions a
  // measurement outcome at all; entry B is where the real 41/0/422 figures actually live, beside the
  // words a reader would recognise them by.
  const entryA = "run A: 18 commits on the PR, 4 recorded refusal(s), never captured";
  const entryB = "run B: floor 0.6557  scored 44  conformant 41  asserted-wrongly 0  referred 422";
  const entries = [entryA, entryB];
  const sourced = (n: string, text: string) => figureSourcedByPhrase(n, outcomeHintsIn(text), entries);

  const real = "Measured ... 41 conformant real pages ...: 0 criteria asserted wrongly, 422 referred.";
  for (const n of ["41", "0", "422"]) {
    assert.ok(sourced(n, real), `${n} sits beside its outcome word in entry B and must be sourced`);
  }

  // M3: restoring the old undated line reuses 18 and 4 -- both DO appear somewhere in the corpus (entry
  // A), which is exactly the coincidence the old `gates.includes(n)` rule fell for (README.md:34's "18
  // real pages ... 4 referred", #1599). Neither ever sits beside "real pages" or "referred" in any entry,
  // so the phrase check must reject both, or the mutation this row exists to catch is back.
  const restored = "Measured on 18 real pages … 0 criteria asserted wrongly, 4 referred.";
  assert.equal(sourced("18", restored), false,
    "18 sits only in entry A, never beside 'real pages' -- coincidence must not source it");
  assert.equal(sourced("4", restored), false,
    "4 sits only in entry A, never beside 'referred' -- coincidence must not source it");

  // The mutation itself, stated rather than merely implied: the OLD rule this row replaces asked only
  // whether the joined corpus CONTAINS the digits, with no entry or outcome-word requirement at all. If
  // that rule comes back, this exact fixture reads sourced for 18 and 4 -- the failure this row is about.
  const oldRuleJoinedCorpus = entries.join("\n");
  assert.ok(["18", "4"].every((n) => oldRuleJoinedCorpus.includes(n)),
    "this fixture only proves the row's point if 18 and 4 really are present by coincidence in the "
    + "corpus -- if this stops being true the fixture needs new numbers, not a passing test");
});

test("PROOF: prose with a number and no outcome is NOT matched, or the guard gets switched off", () => {
  // The half that keeps this usable, driven on synthetic text so it holds whatever the README says today.
  assert.equal(OUTCOME.test("It is ~100 lines and about a second, but it pulls half a gigabyte."), false);
  assert.equal(OUTCOME.test("Measured on 18 real pages; the capture took 12.4 seconds."), false,
    "a figure with a unit is not a claim about findings");
  assert.ok(OUTCOME.test("zero false positives across 1,183 conformant records"),
    "and the sentence this row is about must still match, or the guard covers nothing");
});

test("PROOF: a numeric transition matches with no OUTCOME word, and a version-like number does not", () => {
  // #338's actual addition. try-it.md:73 carries none of the OUTCOME words, so this is the shape that
  // proves the transition signature is doing real work rather than being redundant with OUTCOME/FIGURE.
  assert.ok(NUMERIC_TRANSITION.test("headings went 5 → 0, links 6 → 1, graphics 1 → 0."),
    "the sentence this row is about must match, or the guard still cannot see it");
  assert.ok(NUMERIC_TRANSITION.test("throughput rose from 36.7 -> 12.4 s"), "the ASCII arrow form too");
  assert.equal(NUMERIC_TRANSITION.test("capture -> axe -> judge -> report"), false,
    "a pipeline diagram with no digits either side of an arrow is not a measured transition");
  assert.equal(NUMERIC_TRANSITION.test("Perceive → Navigate → Interact"), false,
    "words joined by an arrow are not a transition just because the arrow this repo also uses appears");
});

test("every file carrying a CLAIM block is IN the list, so one cannot be added unguarded", { skip: SKIP_FIXTURE }, () => {
  // "So the list is the guard" -- this file's own header, and the acknowledged hole in it: a new public
  // claim is protected only if somebody remembers to add its file here. That is a rule a human has to
  // remember, which this repo's own doctrine says does not happen.
  //
  // DERIVED, in the direction that matters. Adding a CLAIM block and not listing the file now fails;
  // removing a file from the list AND deleting its block stays possible, because that is a deliberate act
  // rather than an omission. `docs/` is the whole surface a stranger is sent to, plus the README.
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
  // The vacuity guard, same shape as the one above for NOT_A_MEASURED_CLAIM.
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
  // Synthetic, not read from a real doc -- driven this way so the SHAPE (a duration promise wrapping onto
  // a second physical line, with its sourcing sentence continuing there too) is proven regardless of
  // whatever today's real prose happens to say.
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

