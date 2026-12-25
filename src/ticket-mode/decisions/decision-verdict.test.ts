// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over records built here
/** module: HEY-82 -- the words of the note a `needs a decision` verdict leaves on its run, and how the queue records it */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DECISION_NOTE_CHARS, decisionNoteOf, decisionVerdictNote, isDecisionVerdictNote } from "./decision-verdict.ts";
import type { PullRead } from "../board-view/pull-review-state.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { recordDecisionVerdict } from "../queue/queue-decision-verdict.ts";
import type { RecordedPulls } from "./decision-verdict.types.ts";

const URL = "https://github.com/o/r/pull/7";
const HEAD = "a1b2c3d4e5f6";

test("HEY-82: the note names the pull request and head, then quotes the verdict", () => {
  const note = decisionVerdictNote(URL, HEAD, "**Review**\n\nReading 1\n");
  assert.equal(note, `The reviewer asks for a decision on ${URL} at \`a1b2c3d4\`: \n\n> **Review**\n>\n> Reading 1`);
  assert.equal(isDecisionVerdictNote(note), true);
  assert.equal(isDecisionVerdictNote("Another hand-back"), false);
  assert.equal(isDecisionVerdictNote(undefined), false);
});

test("HEY-82: a long verdict is cut at the end of a line, and the note says so", () => {
  const line = "x".repeat(500);
  const note = decisionVerdictNote(URL, HEAD, [line, line, line].join("\n"));
  assert.ok(note.endsWith(`> ${line}\n> ${line}\n> [cut: the whole verdict is on the pull request]`), note);
  const one = decisionVerdictNote(URL, HEAD, "y".repeat(DECISION_NOTE_CHARS + 1));
  assert.ok(one.includes(`> ${"y".repeat(DECISION_NOTE_CHARS)}\n> [cut`), "a first line that long is cut where it stands");
});

test("HEY-82: a run's note covers each open pull request whose verdict asks, and none reads null", () => {
  const second = "https://github.com/o/r/pull/8";
  const entry = { phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "r", url: URL }, { repo: "r", url: second }] } } as unknown as Parameters<typeof decisionNoteOf>[0];
  const read = (decision?: string) => ({ head: HEAD, ...(decision === undefined ? {} : { decision }) }) as PullRead;
  const unasked = new Map([[URL, read()]]);
  assert.equal(decisionNoteOf(entry, unasked), null);
  const both = new Map([[URL, read("one")], [second, read("two")]]);
  assert.equal(decisionNoteOf(entry, both), `${decisionVerdictNote(URL, HEAD, "one")}\n\n${decisionVerdictNote(second, HEAD, "two")}`);
});

/** A run holding `URL`, whose watch recorded `pullHeads` for it (absent when none is given). */
const entryWithHeads = (pullHeads?: RecordedPulls) =>
  ({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "r", url: URL }] }, ...(pullHeads === undefined ? {} : { pullHeads }) }) as unknown as Parameters<typeof decisionNoteOf>[0];
const asking = new Map([[URL, { head: HEAD, decision: "the question" } as PullRead]]);

test("HEY-118: a note stands while the watch's record of the head holds no approval, and goes once it does", () => {
  const asked = decisionVerdictNote(URL, HEAD, "the question");
  assert.equal(decisionNoteOf(entryWithHeads(), asking), asked, "no record yet: the look's reading stands");
  assert.equal(decisionNoteOf(entryWithHeads({ [URL]: { head: HEAD, approved: false } }), asking), asked, "a record with no review");
  assert.equal(decisionNoteOf(entryWithHeads({ [URL]: { head: HEAD, approved: false, review: "none" } }), asking), asked, "none at the head");
  assert.equal(decisionNoteOf(entryWithHeads({ [URL]: { head: HEAD, approved: true, review: "approved" } }), asking), null, "an approval at the head answers the question");
  assert.equal(decisionNoteOf(entryWithHeads({ [URL]: { head: HEAD, approved: false, review: "changes-requested" } }), asking), asked, "a block at the head may be the one the question was asked over, so it answers nothing");
});

test("HEY-118: a note goes when the watch has recorded another head than the one the verdict was read at", () => {
  assert.equal(decisionNoteOf(entryWithHeads({ [URL]: { head: "ffffffff", approved: false, review: "none" } }), asking), null);
});

/**
 * A finished run's queue, whose one entry holds the `handedBack` note given, when one is given.
 * @param handedBack the note the run is handed back with, if any
 */
const queueWith = (handedBack?: string): Queue => ({ entries: [{ ticket: { key: "A-1", url: "u", title: "t", description: "" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "r", url: URL }] }, ...(handedBack === undefined ? {} : { handedBack }) }] }) as unknown as Queue;

/**
 * The `handedBack` note the queue holds after the verdict's `noted` note is recorded on it.
 * @param handedBack the note the run is handed back with, if any
 * @param noted the note recorded, or null to clear it
 */
const heldAfter = (handedBack: string | undefined, noted: string | null): string | undefined => recordDecisionVerdict(queueWith(handedBack), { key: "A-1", note: noted, now: 1 }).entries[0].handedBack;

test("HEY-82: the note takes a stale block's place and no other hand-back's, and clears only its own", () => {
  const note = decisionVerdictNote(URL, HEAD, "verdict");
  const stale = "r #7 has sat changes requested at `a1b2c3d4` for more than 30 minutes, with no new push and no run: a person decides";
  assert.equal(heldAfter(undefined, note), note);
  assert.equal(heldAfter(stale, note), note);
  assert.equal(heldAfter("The pull requests keep getting feedback", note), "The pull requests keep getting feedback");
  assert.equal(heldAfter(note, null), undefined);
  assert.equal(heldAfter(stale, null), stale);
});
