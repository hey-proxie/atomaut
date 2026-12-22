// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a queue read; nothing is run and no network is reached
/**
 * HEY-285: new-ticket requests failed for four hours, each with its retry, and `needs_attention` listed none of them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { retryWriter } from "../../ticket-mode/failed-retry.ts";
import { dismissWriter, emptyQueue, STOPPED_ON_THE_BOARD } from "../../ticket-mode/queue.ts";
import type { Queue, WriterRun } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { attentionItems } from "../needs-attention.ts";
import { healthOf, NOW, queueOf } from "../board-cases.test.support.ts";
import { fakeBoard } from "../fake-board.test.support.ts";
import { readTools } from "../read-tools.ts";
import { failedRequestItems, QUOTED_REQUEST_CHARS } from "./failed-requests.ts";

const run = (id: string, over: Partial<WriterRun> = {}): WriterRun => ({
  id, request: "Add a retry button", mode: "quick", placement: "auto", form: {}, phase: "finished", queuedAt: NOW - 2000, finishedAt: NOW - 1000, tickets: [], failure: "CreateIssue was refused", ...over,
});
const RETRY = run("w1-retry", { retryOf: { id: "w1", failure: "CreateIssue was refused" }, failure: "CreateIssue was refused again", finishedAt: NOW - 500 });
const listed = (...writers: WriterRun[]) => failedRequestItems({ writers });

test("HEY-285: a request that failed, and whose retry failed, is one needs-you item with its failure and its text", () => {
  const items = attentionItems({ asks: [], queue: queueOf([], { writers: [run("w1"), RETRY] }), health: healthOf() }, NOW).filter((item) => item.kind === "request-failed");
  assert.equal(items.length, 1);
  const [{ key, lane, target, since, reason, act }] = items;
  assert.deepEqual([key, lane, target, since], [null, "needs-you", "w1-retry", NOW - 500]);
  assert.equal(reason, "new-ticket request w1-retry failed and nothing asks again: CreateIssue was refused again. Request: Add a retry button");
  assert.equal(act, "search_tickets first for what it may have filed; only for what is missing, write_tickets(request: \"<the whole text, from board_status(detail: true), queue.writers w1-retry>\", confirm: true); once nothing is missing or that is queued, dismiss w1-retry and w1 on the board");
});

test("HEY-285: a failure the board has not finished with, or that is not a lost request, gives no item", () => {
  assert.deepEqual(listed(run("w1"), run("w1-retry", { phase: "queued", failure: undefined })), [], "a retry waiting");
  assert.deepEqual(listed(run("w1", { failure: `${STOPPED_ON_THE_BOARD}` })), [], "a person's stop");
  assert.deepEqual(listed(run("w1", { team: "A11" })), [], "the dependency sweep asks again itself");
  assert.deepEqual(listed(run("w1", { mode: "grill" })), [], "a grill is a person's");
  assert.deepEqual(listed(run("w1", { failure: undefined })), [], "it did not fail");
  assert.deepEqual(failedRequestItems({}), [], "an older board serves no writers");
});

test("HEY-285: dismissing a retry, failed or not, does not bring the first failure back", () => {
  const before: Queue = { ...emptyQueue(3), writers: [run("w1")] };
  const retried = retryWriter(before, "w1", NOW).queue;
  const done: Queue = { ...retried, writers: retried.writers!.map((each) => (each.id === "w1-retry" ? { ...each, phase: "finished" } : each)) };
  assert.deepEqual(failedRequestItems(dismissWriter(done, "w1-retry")), []);
});

test("HEY-285: a request whose retry the cap refused is listed, and a dismissed one is not", () => {
  const open = ["a", "b", "c"].map((id) => run(id, { phase: "queued", failure: undefined }));
  const capped = retryWriter({ ...emptyQueue(3), writers: [run("w1"), ...open] }, "w1", NOW).queue;
  assert.deepEqual(failedRequestItems(capped).map((item) => item.target), ["w1"]);
  assert.deepEqual(failedRequestItems(dismissWriter(capped, "w1")), []);
});

test("HEY-285: the item names what a run did file, and what asking again would drop", () => {
  const [filed] = listed(run("w1", { tickets: [{ key: "A11-9", url: null, inPick: null }], form: { parent: "A11-1" }, queueAfter: {} as WriterRun["queueAfter"] }));
  assert.match(filed!.reason, /It did file A11-9\. Request:/);
  assert.match(filed!.act, /^search_tickets first .*does not take the placement, project, parent or priority.*queue them yourself$/);
  assert.match(listed(run("w2", { placement: "manual" }))[0]!.act, /does not take the placement/);
});

test("HEY-285: a long request is cut, saying its full length and where the rest is; the failure stays on the reason's first line", () => {
  const request = "x".repeat(QUOTED_REQUEST_CHARS + 100);
  const [{ reason }] = listed(run("w1", { request, failure: "first line\nsecond line" }));
  assert.ok(reason.includes(`first line second line. Request: ${"x".repeat(QUOTED_REQUEST_CHARS)}… (the first 500 of 600 characters; the board keeps the whole text on request w1 until it is dismissed)`), reason);
});

test("HEY-285: board_status with detail, where the item sends the reader, holds the whole text of a long request", async () => {
  const request = "x".repeat(QUOTED_REQUEST_CHARS + 100);
  const board = fakeBoard({ "GET /api/queue": queueOf([], { writers: [run("w1", { request })] }) });
  const status = readTools({ board, now: () => NOW }).find(({ name }) => name === "board_status")!;
  const { queue } = JSON.parse((await status.call({ detail: true })).text);
  assert.equal(queue.writers[0].request, request);
});
