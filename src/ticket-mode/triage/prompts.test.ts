/**
 * HEY-675: the second reader is told what the proof rests on, and the grouping what each note is about
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { batchesOf } from "./notes.ts";
import { groupingPrompt, secondPrompt } from "./prompts.ts";
import { noteOf, verdictOf } from "./triage.test.support.ts";

test("HEY-675: the second reader is told when the pull request merged and what replaced the thing, only where the verdict says", () => {
  const plain = secondPrompt({ goal: "g", note: noteOf("a"), verdict: verdictOf("a", { verdict: "fixed" }) });
  const full = secondPrompt({ goal: "g", note: noteOf("a"), verdict: { ...verdictOf("a", { verdict: "out-of-date", replacedBy: "the own reader" }), mergedAt: "2027-01-01T10:00:00Z" } });
  assert.match(full, /\(merged 2027-01-01T10:00:00Z\)\nReplaced by: the own reader/);
  assert.doesNotMatch(plain, /\(merged |Replaced by:|undefined\)/);
});

test("HEY-675: the grouping is told each note's repository, or that it names none", () => {
  const nowhere = noteOf("b", { members: [{ title: "t", description: "d", from: null, repository: null }] });
  const prompt = groupingPrompt({ goal: "g", notes: [noteOf("a"), nowhere].map((note) => ({ note, verdict: verdictOf(note.id) })), openTickets: [] });
  assert.match(prompt, /"id":"a"[^}]*"repository":"acme\/app"/);
  assert.match(prompt, /"id":"b"[^}]*"repository":null/);
});

test("HEY-675: the notes are cut into batches of the size asked", () => {
  const notes = ["a", "b", "c"].map((id) => noteOf(id));
  assert.deepEqual(batchesOf(notes, 2).map((batch) => batch.map(({ id }) => id)), [["a", "b"], ["c"]]);
});
