/**
 * HEY-285: new-ticket requests failed for four hours, each with its retry, and `needs_attention` listed none of them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { retryWriter } from "../../ticket-mode/outside-calls/failed-retry.ts";
import type { Queue, WriterRun } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { dismissWriter, emptyQueue, STOPPED_ON_THE_BOARD } from "../../ticket-mode/queue-store/queue.ts";
import { healthOf, NOW, queueOf } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { checkInTools } from "../check-in/check-in-tool.ts";
import { attentionItems } from "../needs-attention.ts";
import { readTools } from "../read-tools.ts";
import { failedRequestItems, QUOTED_REQUEST_CHARS } from "./failed-requests.ts";

const run = (id: string, over: Partial<WriterRun> = {}): WriterRun => ({
  id, request: "Add a retry button", mode: "quick", placement: "auto", form: {}, phase: "finished", queuedAt: NOW - 2000, finishedAt: NOW - 1000, tickets: [], failure: "CreateIssue was refused", ...over,
});
const RETRY = run("w1-retry", { retryOf: { id: "w1", failure: "CreateIssue was refused" }, failure: "CreateIssue was refused again", finishedAt: NOW - 500 });
const listed = (...writers: WriterRun[]) => failedRequestItems({ writers });

test("HEY-285: a request that failed, and whose retry failed, is one needs-you item with its failure and its text", () => {
  const items = attentionItems({ asks: [], queue: queueOf([], { writers: [run("w1"), RETRY] }), health: healthOf({}) }, NOW).filter((item) => item.kind === "request-failed");
  assert.equal(items.length, 1);
  const [{ key, lane, target, since, reason, act }] = items;
  assert.deepEqual([key, lane, target, since], [null, "needs-you", "w1-retry", NOW - 500]);
  assert.equal(reason, "new-ticket request w1-retry failed and nothing asks again: CreateIssue was refused again. Request: Add a retry button");
  assert.equal(act, "search_tickets first for what was filed already; for a request that filed nothing and is still wanted, write_tickets(retry_of: \"<id>\", confirm: true), which the daily cap does not count; once nothing is missing or it is queued, dismiss(requests: [\"w1-retry\", \"w1\"], confirm: true)");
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
  const done: Queue = { ...retried, writers: present(retried.writers, "the writer runs of the retried queue").map((each) => (each.id === "w1-retry" ? { ...each, phase: "finished" } : each)) };
  assert.deepEqual(failedRequestItems(dismissWriter(done, "w1-retry")), []);
});

test("HEY-285: a request whose retry the cap refused is listed, and a dismissed one is not", () => {
  const open = ["a", "b", "c"].map((id) => run(id, { phase: "queued", failure: undefined }));
  const capped = retryWriter({ ...emptyQueue(3), writers: [run("w1"), ...open] }, "w1", NOW).queue;
  assert.deepEqual(failedRequestItems(capped).map((item) => item.target), ["w1"]);
  assert.deepEqual(failedRequestItems(dismissWriter(capped, "w1")), []);
});

test("HEY-285: an item whose run filed a ticket, or was asked again this way already, asks only for what is missing", () => {
  const [filed] = listed(run("w1", { tickets: [{ key: "A11-9", url: null, inPick: null }] }));
  assert.match(filed.reason, /It did file A11-9\. Request:/);
  assert.match(filed.act, /<only what is missing, from board_status\(request: <id>\)>/);
  assert.doesNotMatch(filed.act, /retry_of/);
  assert.doesNotMatch(listed(run("w2", { capFree: true }))[0].act, /retry_of/);
});

test("HEY-285: requests with one cause are one item with a count and the list, and another cause is another item", () => {
  const items = listed(
    run("wmxyz2cjs-retry", { request: "first", failure: "CreateIssue was refused for A11-1 after 3 tries", finishedAt: NOW - 100 }),
    run("wmxyrri4z-retry", { request: "second", failure: "CreateIssue was refused for A11-22 after 4 tries", finishedAt: NOW - 900 }),
    run("w3", { failure: "it stopped without writing an outcome" }));
  assert.equal(items.length, 2);
  assert.equal(items[0].reason, "2 new-ticket requests failed with one cause and nothing asks again: CreateIssue was refused for A11-1 after 3 tries. Requests: wmxyz2cjs-retry (first); wmxyrri4z-retry (second)");
  assert.equal(items[0].since, NOW - 900);
  assert.match(items[0].act, /dismiss\(requests: \["wmxyz2cjs-retry", "wmxyrri4z-retry"\], confirm: true\)$/);
  assert.equal(items[1].target, "w3");
});

test("HEY-285: a long request is cut, saying its full length and where the rest is; the failure stays on the reason's first line", () => {
  const request = "x".repeat(QUOTED_REQUEST_CHARS + 100);
  const [{ reason }] = listed(run("w1", { request, failure: "first line\nsecond line" }));
  assert.ok(reason.includes(`first line second line. Request: ${"x".repeat(QUOTED_REQUEST_CHARS)}… (the first 500 of 600 characters; board_status(request: "w1") gives the whole text)`), reason);
});

test("HEY-285: board_status(request) holds the whole text of one request, however large the board's detail is", async () => {
  const request = "x".repeat(QUOTED_REQUEST_CHARS + 100);
  const others = Array.from({ length: 60 }, (_, index) => run(`o${index}`, { request: "y".repeat(4000) }));
  const board = fakeBoard({ "GET /api/queue": queueOf([], { writers: [...others, run("w1", { request })] }) });
  const status = present(readTools({ board, now: () => NOW }).find(({ name }) => name === "board_status"), "the board_status read tool");
  const whole = await status.call({ request: "w1" });
  assert.equal(JSON.parse(whole.text).request, request);
  const missing = await status.call({ request: "nope" });
  assert.match(missing.text, /no new-ticket request nope/);
});

test("HEY-691: check_in lists a failure whose retry failed and one nobody retried under needs you, and not one its retry mended", async () => {
  const mended = [run("wmended", { request: "mended", retried: true }), run("wmended-retry", { failure: undefined, retryOf: { id: "wmended", failure: "CreateIssue was refused" }, tickets: [{ key: "A11-917", url: null, inPick: null }] })];
  const alone = run("walone", { request: "nobody retried", failure: "it stopped without writing an outcome" });
  const writers = [run("w1", { retried: true }), RETRY, alone, ...mended];
  const board = fakeBoard({ "GET /api/queue": queueOf([], { writers }), "GET /api/session-asks": { at: NOW, asks: [] }, "GET /api/health": healthOf({}) });
  const { text } = await checkInTools({ board, now: () => NOW })[0].call({});
  assert.match(text, /needs you: 2 /);
  assert.ok(text.includes("new-ticket request w1-retry failed") && text.includes("new-ticket request walone failed"), text);
  assert.doesNotMatch(text, /wmended/);
});
