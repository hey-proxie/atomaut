/**
 * Split out of `src/packaging/public-claim.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: DURATION_PROMISE, DURATION_UNIT, NOT_A_DURATION_CLAIM, UNDER_REMEASUREMENT, assertDurationClaimSourced, assertMeasuredClaimSourced, citesMeasurementRecord, claimLikeLinesOutsideBlocks, durationClaimParagraphsIn, durationClaimParagraphsOutsideBlocks, figureSourcedByPhrase, figureToken, outcomeHintsIn, walkDocs.
 */
// @ts-check

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import {
  FIGURE, NOT_A_MEASURED_CLAIM, NUMERIC_TRANSITION, OUTCOME, OUTCOME_HINTS, REPO,
  citedMeasurementRecords, figuresIn, readProjectFile, recordedGateEntries,
} from "./public-claim.test.support-1.ts";

export /**
 * #338: this used to read `claimLikeLinesOutsideBlocks("README.md")` ALONE. The duration-promise check
 * below it already looped over every `CLAIM_FILES` entry; this one did not, so `docs/try-it.md:73` — 92
 * lines above that file's own CLAIM block — was invisible to the figure guard no matter what it said,
 * the exact "guarded file, unguarded line" shape #313 fixed for durations and left standing here.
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

export /** Sentences outside every claim block that read as a measured result. */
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

export /** True if SOME recorded gate entry contains this figure as its own token AND, in that same entry, at
 * least one of the sentence's own outcome words -- the two facts have to come from the same run, not
 * merely from the same multi-megabyte pile of everything ever recorded. */
function figureSourcedByPhrase(digits: string, hints: RegExp[], entries: string[]): boolean {
  if (hints.length === 0) return false; // no outcome word at all -- nothing for this figure to sit beside
  const token = figureToken(digits);
  return entries.some((entry) => token.test(entry) && hints.some((hint) => hint.test(entry)));
}

export /** A figure token, bounded so it cannot match as a FRAGMENT of a longer number, a hash, or a timestamp --
 * `41` must not match inside `41c41` or `2026-09-08T17:17:14Z`'s digits either side of it. */
function figureToken(digits: string): RegExp {
  return new RegExp(`(?<![\\w.])${digits}(?![\\w.])`);
}

export /** Which of `OUTCOME_HINTS` a claim-like sentence actually uses -- only those are asked of a gate entry,
 * so a figure is never sourced by a hint the sentence never made. */
function outcomeHintsIn(text: string): RegExp[] {
  return OUTCOME_HINTS.filter((hint) => hint.test(text));
}

export /* #313: A TIME/DURATION PROMISE IS A CLAIM TOO, and every check above only ever looked for a NUMERAL.
 * "Expect the run to take a few minutes." carries no digit, so it was invisible to `figuresIn` even had
 * it been inside the guarded block -- and it was not: `docs/try-it.md`'s CLAIM block sources only the
 * corpus and real-page denominators, 105 lines below this sentence.
 *
 * THE PROMISE IS REAL AND UNSOURCED, NOT WRONG. The only recorded timing for a page of this shape is
 * `CLAUDE.md`'s "abandoned at the 280 s hard timeout", measured on the deprecated UTM guests under an
 * older recording format -- not a figure this claim could honestly cite. #311 (fleet-gated) is the row
 * that produces a current one. Until it lands, the honest state is the same one this file already
 * requires of a withdrawn NUMERIC figure: say plainly that the exact timing is under re-measurement,
 * rather than asserting a duration nothing currently backs.
 *
 * PARAGRAPH-SCOPED, not line-scoped like the OUTCOME/FIGURE scan above. These files hard-wrap (the same
 * fact the denominator regexes above use `\s+` for), so "Expect the run to take a few minutes." and its
 * sourcing sentence routinely fall on different physical lines of the same paragraph. Scanning by
 * paragraph (blank-line-separated) means a duration promise and an adjacent "under re-measurement"
 * sentence are read together regardless of where the editor wrapped them.
 */
const DURATION_PROMISE = /\b(?:takes?|took|expect(?:s|ed)?|costs?)\b/i;

export const DURATION_UNIT = /\b(?:minutes?|seconds?|hours?)\b/i;

export const UNDER_REMEASUREMENT = /under\s+re-measurement\s+since\s+\d{4}-\d{2}-\d{2}/i;

export /**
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

export function assertDurationClaimSourced(file: string): void {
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

export /** A duration promise that dates its measurement ("Measured 2026-09-24 ...") and links the record it came from
 * (a11ign#4531): sourced by the same rule as a figure above, so the record must exist and be headed 'Measured <date>'. */
function citesMeasurementRecord(file: string, text: string, read = readProjectFile): boolean {
  return /\bMeasured\s+\d{4}-\d{2}-\d{2}\b/.test(text) && citedMeasurementRecords(file, text, read).length > 0;
}

export /** Paragraphs (outside every claim block) that promise a duration, keyed by the line their text starts on. */
function durationClaimParagraphsOutsideBlocks(file: string): { line: number; text: string }[] {
  return durationClaimParagraphsIn(readFileSync(path.join(REPO, file), "utf8"));
}

export /** The pure half of `durationClaimParagraphsOutsideBlocks`, so the paragraph/list-boundary logic itself
 * is testable on synthetic text and cannot drift out of sync with whatever the real docs say today. */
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
  // A markdown LIST has no blank line between items, so a blank-line-only paragraph boundary joins every
  // bullet in a list into one "paragraph" -- which is how a duration promise in one bullet and unrelated
  // prose three bullets later ended up read as a single claim. Each list item starts its own paragraph.
  const LIST_ITEM = /^(?:[-*]|\d+\.)\s/;
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (line.includes("CLAIM:BEGIN")) inClaimBlock = true;
    if (inClaimBlock) paraTouchedBlock = true; // a paragraph straddling the block is never "outside" it
    if (line.includes("CLAIM:END")) inClaimBlock = false;
    if (line === "") {
      flush();
      return;
    }
    if (LIST_ITEM.test(line)) flush(); // a new bullet/numbered item is never a continuation
    if (para.length === 0) paraStartLine = index + 1;
    para.push(line);
  });
  flush();
  return found;
}

export /** Every markdown file under `docs/`, which with the README is the surface a stranger is sent to. */
function walkDocs(dir = "docs"): string[] {
  return readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walkDocs(rel);
    return entry.name.endsWith(".md") ? [rel] : [];
  });
}
