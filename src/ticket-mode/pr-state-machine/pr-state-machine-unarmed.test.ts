// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure transitions
/** HEY-56: the merge queue transitions of a pull request the queue never removed. The arm bot is asked once for a head that is approved, green and unarmed, and a removal that follows is answered as a first one is. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PullQueue, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { queueStep, type QueuePull, type QueueStep } from "./pr-state-machine.ts";

const URL = "https://github.com/a11ign/agent-org/pull/2146";
const HEAD = "c3f2b457e09fb02e0e46763028d538694c498674";
const NOW = Date.parse("2026-12-15T04:16:00Z");
const BECAUSE = "approved, green and unarmed for 15 minutes";
const NEW_ASK: QueueHead = { head: HEAD, step: "asked", removals: 0 };
const ASKED: QueueHead = { ...NEW_ASK, armAskedAt: NOW };

const readWith = (queue: PullQueue): QueuePull["read"] => ({ head: HEAD, queue, approvedAtHead: true, conflicting: false });
const pullWith = (over: Partial<QueuePull> = {}): QueuePull => ({ url: URL, now: NOW, read: readWith({ queued: false, removals: [] }), canRearm: true, canReadRuns: true, roundOver: true, unarmedSince: NOW - 16 * 60_000, ...over });
const removedFor = (removal: QueueRemoval): QueuePull => pullWith({ read: readWith({ queued: false, removals: [removal] }) });
const watched = (pull: QueuePull, known?: QueueHead): QueueStep => queueStep(pull, { on: "watch", known });
const answered = (refused: string | null, record: QueueHead = NEW_ASK): QueueStep => queueStep(pullWith(), { on: "armed", record, because: BECAUSE, refused, now: NOW });

test("HEY-56: a head found approved, green and unarmed is asked about, and the answer records when", () => {
  assert.deepEqual(watched(pullWith()), { do: "ask-arm-bot", record: NEW_ASK, because: BECAUSE });
  assert.deepEqual(answered(null), { do: "answer", record: ASKED, say: [`${URL} was asked to be armed: ${BECAUSE}`] });
});

test("HEY-56: a head already asked about is not asked again, queued or not", () => {
  assert.deepEqual(watched(pullWith(), ASKED), { do: "answer", record: ASKED });
  const queued = readWith({ queued: true, removals: [] });
  assert.deepEqual(watched(pullWith({ unarmedSince: undefined, read: queued }), ASKED), { do: "answer", record: ASKED });
});

test("HEY-56: a refused ask is kept with no time, asked again, and said again only when the reason changed", () => {
  const refused: QueueHead = { ...NEW_ASK, refused: "HTTP 404" };
  assert.deepEqual(answered("HTTP 404"), { do: "answer", record: refused, say: [`${URL} could not be asked to be armed (HTTP 404), asked again next watch`] });
  assert.deepEqual(watched(pullWith(), refused), { do: "ask-arm-bot", record: refused, because: BECAUSE });
  assert.deepEqual(answered("HTTP 404", refused), { do: "answer", record: refused });
  assert.deepEqual(answered(null, refused), { do: "answer", record: ASKED, say: [`${URL} was asked to be armed: ${BECAUSE}`] });
});

test("HEY-56: nothing is asked of a head not found stuck, nor where the arm bot cannot be asked, the head is not approved or it conflicts", () => {
  const read = pullWith().read;
  const cases: readonly (readonly [string, QueuePull])[] = [
    ["not stuck", pullWith({ unarmedSince: undefined })],
    ["the code host cannot ask", pullWith({ canRearm: false })],
    ["not approved at this head", pullWith({ read: { ...read, approvedAtHead: false } })],
    ["it conflicts", pullWith({ read: { ...read, conflicting: true } })],
  ];
  for (const [what, pull] of cases) assert.deepEqual(watched(pull), { do: "answer", record: undefined }, what);
});

test("HEY-56: a removal after the ask is answered as a first removal is", () => {
  const removal: QueueRemoval = { at: NOW, reason: "failed_checks", actor: "github-merge-queue", groupCommit: "3a79176dacf2b6c34571d8c490daf1cb946dee88" };
  assert.deepEqual(watched(removedFor(removal), ASKED), { do: "read-failure", removal, count: 1, prior: undefined });
  const conflict: QueueRemoval = { ...removal, reason: "merge_conflict" };
  assert.deepEqual(watched(removedFor(conflict), ASKED), { do: "answer", record: { head: HEAD, step: "round", removals: 0 }, round: { kind: "conflict", removal: conflict } });
});

test("HEY-56: the ask recorded for a head the pull request moved off is dropped, and the new head is asked about when it is found stuck", () => {
  const before: QueueHead = { ...ASKED, head: "d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3" };
  assert.deepEqual(watched(pullWith(), before), { do: "ask-arm-bot", record: NEW_ASK, because: BECAUSE });
  assert.deepEqual(watched(pullWith({ unarmedSince: undefined }), before), { do: "answer", record: undefined });
});
