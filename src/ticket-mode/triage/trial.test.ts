/**
 * HEY-675: the trial reads a sorting done by hand and holds a run against it
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { comparison } from "./comparison.ts";
import { noteOf, REPOSITORY, verdictOf } from "./triage.test.support.ts";
import type { TriageResult } from "./triage.types.ts";
import { handSortingIn, mergedIn, notesIn } from "./trial-inputs.ts";

function sortedByHand(): string {
  const folder = temporaryDirectory("triage-hand-");
  const write = (name: string, text: string) => writeFileSync(join(folder, name), text);
  write("batch-b.json", JSON.stringify([{ id: "found:A-2:y", severity: null, since: "x", members: [{ title: "second", description: "d" }] }]));
  write("batch-a.json", JSON.stringify([{ id: "found:A-1:x", severity: "docs", members: [{ title: "first", description: "d", from: "A-1", repository: "acme/app" }] }]));
  write("out-a.json", JSON.stringify([{ id: "found:A-1:x", verdict: "FILE" }]));
  write("applied-a.txt", "A-10 queued on a model | a ticket\ndropped 1 dismissed\nB2-7 backlog | another\nA-10 recorded the decision in A-10's Decisions dismissed\n");
  return folder;
}

test("HEY-675: the notes are the batch files', with no severity where none was marked", async () => {
  const notes = await notesIn(sortedByHand());
  assert.deepEqual(notes.map(({ id, severity }) => [id, severity]), [["found:A-1:x", "docs"], ["found:A-2:y", undefined]]);
  assert.deepEqual(notes[1].members, [{ title: "second", description: "d", from: null, repository: null }]);
});

test("HEY-675: the sorting by hand is its verdicts and the tickets that were filed", async () => {
  const hand = await handSortingIn(sortedByHand());
  assert.deepEqual([...hand.verdicts], [["found:A-1:x", "FILE"]]);
  assert.equal(hand.tickets, 2);
});

test("HEY-675: merged pull requests are cut to the run's repositories and the time the code is read at", () => {
  const text = "app#3 2027-01-01T09:00 in time\napp#4 2027-01-01T11:00 later\nother#5 2027-01-01T09:00 elsewhere\nnot a line\n";
  assert.deepEqual(mergedIn(text, [REPOSITORY], "2027-01-01T10:00"), [{ repository: "acme/app", number: 3, title: "in time", mergedAt: "2027-01-01T09:00" }]);
});

test("HEY-675: the comparison names each serious note closed or judged differently, and no other", () => {
  const notes = [noteOf("found:A-1:closed"), noteOf("found:A-2:differs"), noteOf("found:A-3:same"), noteOf("found:A-4:minor", { severity: "docs" }), noteOf("found:A-5:missed")];
  const result: TriageResult = {
    verdicts: [
      { ...verdictOf("found:A-1:closed", { verdict: "fixed", proof: { pull: "acme/app#7" } }), secondLook: { answer: "agrees", reason: "held | twice" } },
      { ...verdictOf("found:A-2:differs", { verdict: "unsure", settledBy: "one log" }), claimed: "fixed", refused: "it gives no proof" },
      verdictOf("found:A-3:same"), verdictOf("found:A-4:minor", { verdict: "small" }),
    ],
    closing: ["found:A-1:closed"], unjudged: ["found:A-5:missed"], failures: ["notes-2.json: cut"], usd: 1.234, readerTokens: 10, refused: [],
    groups: [{ title: "Mend it", cause: "c", repository: "acme/app", ids: ["found:A-3:same"], servesGoal: true }],
  };
  const hand = { verdicts: new Map([["found:A-1:closed", "FIXED"], ["found:A-2:differs", "FILE"], ["found:A-3:same", "FILE"], ["found:A-4:minor", "FILE"]]), tickets: 2 };
  const words = comparison(notes, result, hand);
  assert.match(words, /Notes: 5, serious: 4\. Cost: \$1\.23, second reader: 10 tokens\./);
  assert.match(words, /Same verdict: 2 of 5 notes, 2 of 4 serious ones\. Tickets: triage 1 \(0 groups refused\), by hand 2\./);
  assert.match(words, /\| fixed \| 1 \| 1 \|/);
  assert.match(words, /would close \(1\)[\s\S]*\| A-1 \| title of found:A-1:closed .* proof: acme\/app#7; second look agrees: held \\\| twice \|/);
  assert.match(words, /another verdict \(2\)[\s\S]*\| A-2 \| .* \| UNSURE \| FILE \| judge said fixed, refused: it gives no proof; would be settled by one log \|/);
  assert.match(words, /\| A-5 \| .* \| NOT JUDGED \| NONE \|/);
  assert.doesNotMatch(words, /title of found:A-4/);
  assert.match(words, /\| Mend it \| acme\/app \| 1 \| yes \|/);
  assert.match(words, /notes-2\.json: cut/);
});
