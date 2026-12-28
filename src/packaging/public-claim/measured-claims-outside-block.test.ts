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

import { CLAIM_FILES, figuresIn, recordedGateEntries, REPO, SKIP_FIXTURE } from "./claim-fixture.ts";
import type { ClaimParagraph } from "./index.types.ts";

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
    .filter(({ text }) => Object.keys(NOT_A_MEASURED_CLAIM).every((key) => !text.includes(key)))
    .filter(({ text }) => {
      const hints = outcomeHintsIn(text);
      return figuresIn(text).some((n) => !figureSourcedByPhrase(n.replaceAll(',', ""), hints, entries));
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
function claimLikeLinesOutsideBlocks(file: string): ClaimParagraph[] {
  const source = readFileSync(path.join(REPO, file), "utf8");
  const begin = source.indexOf("<!-- CLAIM:BEGIN");
  const end = source.indexOf("CLAIM:END");
  let offset = 0;
  return source.split("\n").flatMap((text, index): ClaimParagraph[] => {
    const at = offset;
    offset += text.length + 1;
    const isInsideBlock = begin !== -1 && end > begin && at > begin && at < end;
    const isMeasuredClaim = (OUTCOME.test(text) && FIGURE.test(text)) || NUMERIC_TRANSITION.test(text);
    return !isInsideBlock && isMeasuredClaim ? [{ line: index + 1, text: text.trim() }] : [];
  });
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
  return new RegExp(String.raw`(?<![\w.])${digits}(?![\w.])`);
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
  const isSourced = (n: string, text: string) => figureSourcedByPhrase(n, outcomeHintsIn(text), entries);

  const real = "Measured ... 41 conformant real pages ...: 0 criteria asserted wrongly, 422 referred.";
  for (const n of ["41", "0", "422"]) {
    assert.ok(isSourced(n, real), `${n} sits beside its outcome word in entry B and must be sourced`);
  }

  const restored = "Measured on 18 real pages … 0 criteria asserted wrongly, 4 referred.";
  assert.equal(isSourced("18", restored), false,
    "18 sits only in entry A, never beside 'real pages' -- coincidence must not source it");
  assert.equal(isSourced("4", restored), false,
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
