/**
 * HEY-694: A11-1239's 18:55 to 20:29:57Z on 1 January 2027, when rounds about control #300 took announcement-emulator #552, approved and green, out of the merge queue twice. Replayed through the queue's own transitions and the fake code host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { feedbackRound } from "../queue/queue-transitions.ts";
import { recordPullHeads } from "../queue/review/queue-pull-heads.ts";
import { acceptanceRoundLine } from "../review-blocks/block.ts";
import { reconcileRoundScope } from "./round-reads.ts";
import { approvedAt, CONTROL, EMULATOR, finishedRun, holdingBoard, inPhase, KEY, pullsAt, roundEnded, unapprovedAt } from "./round-scope-fixture.ts";

const at = (time: string): number => Date.parse(`2027-01-01T${time}Z`);
const on = (url: string) => ({ url, on: true });
const off = (url: string) => ({ url, on: false });

const paperwork = acceptanceRoundLine(CONTROL, { fault: "acceptance", command: "", reason: "4 pieces missing", at: 0, misses: ["a", "b", "c", "d"] });

test("HEY-694: replay of A11-1239's timeline: rounds about #300 leave the approved #552 in the queue", async () => {
  const board = holdingBoard(finishedRun([EMULATOR], { [EMULATOR]: unapprovedAt("e1") }));
  const round = (time: string, feedback: string) => {
    board.change((queue) => inPhase(feedbackRound(queue, KEY, { feedback, now: at(time), heads: undefined }), "running"));
  };
  const ended = (time: string, heads: Readonly<Record<string, ReturnType<typeof approvedAt>>>) => {
    board.change((queue) => recordPullHeads(roundEnded(queue, [EMULATOR, CONTROL], at(time)), KEY, { heads, now: at(time) }));
  };

  round("18:55:00", `reviewer requested changes on ${EMULATOR} at e1: fix what its review found, then push.`);
  assert.deepEqual(await board.pass(at("18:55:10")), [], "unapproved, and the round may be short");
  assert.deepEqual(await board.pass(at("18:58:00")), [on(EMULATOR)]);
  board.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, opened: pullsAt(CONTROL) })));
  assert.deepEqual(await board.pass(at("19:41:00")), [on(CONTROL)], "a pull request the round opened is held at once");
  board.setClock(at("19:44:00"));
  await reconcileRoundScope(board.context, EMULATOR, { head: "e2", isApproved: true });
  assert.deepEqual(board.host.queues.holds, [], "still held, and asked nothing again");
  ended("20:05:54", { [EMULATOR]: approvedAt("e2"), [CONTROL]: unapprovedAt("c1") });
  assert.deepEqual(await board.pass(at("20:05:54")), [off(EMULATOR), off(CONTROL)]);

  round("20:14:18", paperwork);
  assert.deepEqual(await board.pass(at("20:14:28")), []);
  ended("20:15:41", { [EMULATOR]: approvedAt("e2"), [CONTROL]: unapprovedAt("c1") });
  assert.deepEqual(await board.pass(at("20:15:53")), [], "a round of 83 seconds holds neither");

  round("20:17:45", `reviewer requested changes on ${CONTROL} at c1: fix what its review found, then push.`);
  assert.deepEqual(await board.pass(at("20:17:57")), []);
  assert.deepEqual(await board.pass(at("20:20:44")), []);
  assert.deepEqual(await board.pass(at("20:20:45")), [on(CONTROL)]);
  ended("20:29:57", { [EMULATOR]: approvedAt("e2"), [CONTROL]: unapprovedAt("c2") });
  assert.deepEqual(await board.pass(at("20:29:57")), [off(CONTROL)]);
});
