/** module: HEY-52 -- what a person's decision, and an automatic answer still owed a re-review, do to a run's records */
import assert from "node:assert/strict";
import { test } from "node:test";

import { decisionVerdictNote } from "../decisions/decision-verdict.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import { interventionsView } from "../queue/interventions.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { automaticAnswerSince, personsDecisionLanded } from "./person-decision.ts";

const RECORD = { question: "q", answer: "take 5.10", confidence: 0.97, sources: [], at: 100, pull: { url: "u", head: "h" } };
const HELD = { ticket: { key: "A", title: "t", url: "", description: "Fix it." }, phase: "finished", autoAnswer: RECORD } as unknown as Entry;
const asked = { url: "u", head: "h", since: 50 };

test("HEY-52: a re-review is owed the automatic answer of its own pull request and head, given after the last look and not overruled", () => {
  assert.deepEqual(automaticAnswerSince(HELD, asked), [{ kind: "added", text: "* **Decision:** take 5.10 (the board's automatic answer)" }]);
  for (const other of [{ url: "other" }, { head: "other" }, { since: undefined }, { since: 100 }]) assert.deepEqual(automaticAnswerSince(HELD, { ...asked, ...other }), [], JSON.stringify(other));
  assert.deepEqual(automaticAnswerSince({ ...HELD, autoAnswer: { ...RECORD, overruledAt: 120 } }, asked), []);
  assert.deepEqual(automaticAnswerSince(undefined, asked), []);
});

const decided = (words: string): string => `Fix it.\n\n## Decisions (Dana, 2026-12-26)\n\n* **Decision:** ${words}\n`;
const queueWith = (entry: Partial<Entry>): Queue => ({ entries: [{ ...HELD, ...entry }] }) as unknown as Queue;
const overruledAt = (entry: Partial<Entry>, words = "Overrules the automatic answer: hold the plan."): number | undefined =>
  personsDecisionLanded(queueWith(entry), "A", { before: "Fix it.", after: decided(words), now: 200 }).entries[0].autoAnswer?.overruledAt;

test("HEY-52: only a decision that opens with the words overrules, and an answer overruled or closed already is left as it is", () => {
  assert.equal(overruledAt({}), 200);
  assert.equal(overruledAt({}, "Keep it; nothing overrules the automatic answer."), undefined);
  assert.equal(overruledAt({ autoAnswer: { ...RECORD, overruledAt: 120 } }), 120);
  assert.equal(overruledAt({ autoAnswer: { ...RECORD, closedAt: 120 } }), undefined);
});

test("HEY-52: a decision written through the board's route counts as the answer to the reviewer's question the card asks", () => {
  const handedBack = decisionVerdictNote("u", "abcdef12", "needs a decision");
  const written = { key: "A", description: decided("Accept it."), updatedAt: "2026-12-26T00:00:00Z" };
  const queue = decisionLanded(queueWith({ handedBack, autoAnswer: undefined }), written, 200);
  assert.equal(interventionsView(queue, 200).days.at(-1)?.personAnswers, 1);
});
