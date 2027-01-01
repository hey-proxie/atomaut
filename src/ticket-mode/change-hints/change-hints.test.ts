/**
 * HEY-287: a stored delivery has its pull request read at once. It is only a hint: what is recorded comes from the code host, the timers stay, and a host with no receiver starts nothing.
 */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { recordPullStates } from "../queue/queue-transitions.ts";
import type { LaterWindow } from "./change-hints.types.ts";
import { hintedBoard, line, settled, T0 } from "./fixture.ts";
import { hintOf } from "./hint.ts";
import { READ_WINDOW_MS, readRequests } from "./read-requests.ts";
import type { HeldPull } from "./read-requests.types.ts";
import { changeHintSourceOf } from "./start.ts";
import type { Stop } from "./start.types.ts";
import { webhookSource } from "./webhook-source.ts";

const MERGED = { state: "merged" as const, ended: { mergedAt: "2026-12-23T09:59:00Z", mergeCommit: "c".repeat(40) } };

test("HEY-287: a delivery causes one read of its pull request, which starts the reviewer of its green head", async () => {
  const board = await hintedBoard();
  assert.equal(board.reads("readReviewState"), 0, "nothing is read with no delivery");
  await board.deliver({});
  assert.equal(board.reads("refreshPull"), 1, "what was read of the repository is dropped once, so its reads share one query");
  assert.equal(board.reviewer.started.length, 1);
});

test("HEY-692: a delivery's pull request is forgotten as one an event named, so the code host knows its events arrive", async () => {
  const board = await hintedBoard();
  const said: unknown[] = [];
  board.host.refreshPull = (_url, options) => { said.push(options); };
  await board.deliver({});
  assert.deepEqual(said, [{ fromEvent: true }]);
});

test("HEY-287: a repeated and a reordered delivery change nothing and read nothing more", async () => {
  const board = await hintedBoard();
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "merged";
  present(board.host.pullAt(board.url), "the pull request at the board's url").ended = MERGED.ended;
  await board.deliver({ action: "closed" });
  const recorded = board.fixture.store.get();
  const calls = board.host.calls.length;
  await board.deliver({ action: "closed" });
  await board.deliver({ deliveryId: "d-2", action: "closed" });
  await board.deliver({ deliveryId: "d-0", action: "synchronize" });
  await board.endWindow();
  assert.equal(board.fixture.store.get(), recorded, "the queue is unchanged");
  assert.equal(board.host.calls.length, calls, "and the code host is asked nothing more");
});

test("HEY-287: a delivery stored twice reads its pull request once, even when the window has ended", async () => {
  const board = await hintedBoard({ green: false });
  await board.deliver({});
  await board.endWindow();
  await board.deliver({});
  assert.equal(board.reads("refreshPull"), 1);
});

test("HEY-287: hints that could not be taken are reported again by the next look", async () => {
  const { paths, append } = sourceFiles();
  const source = webhookSource({ ...paths, now: clockAtT0, log: noop, schedule: stopperOf });
  const taken: number[] = [];
  await source.look(noop);
  append(line());
  await source.look(() => { throw new Error("the queue of runs could not be read"); });
  await source.look((hints) => { taken.push(hints.length); });
  assert.deepEqual(taken, [1]);
});

/** A queue and a cursor in a folder of their own, and `append`, which stores a delivery. */
function sourceFiles() {
  const folder = temporaryDirectory("change-hints-source-");
  const paths = { queuePath: join(folder, "queue.jsonl"), cursorPath: join(folder, "cursor") };
  return { paths, append: (delivery: ReturnType<typeof line>): void => appendFileSync(paths.queuePath, `${JSON.stringify(delivery)}\n`) };
}

test("HEY-287: a delivery that never arrives is caught by the next poll", async () => {
  const board = await hintedBoard();
  await board.look();
  assert.equal(board.reviewer.started.length, 0);
  await board.pool.startGreenReviewers();
  assert.equal(board.reviewer.started.length, 1);
});

test("HEY-287: a merge delivery records the merge with its commit, and a later tracker open does not undo it", async () => {
  const board = await hintedBoard();
  Object.assign(present(board.host.pullAt(board.url), "the pull request at the board's url"), MERGED);
  await board.deliver({ action: "closed" });
  assert.equal(board.entry().pullStates?.[board.url], "merged");
  const events = (queue = board.fixture.store.get()) => (queue.runLog?.["NBF-1"] ?? []).filter((event) => event.kind === "merged");
  assert.deepEqual(events().map((event) => event.kind === "merged" && event.commit), [MERGED.ended.mergeCommit]);
  const refreshed = recordPullStates(board.fixture.store.get(), new Map([["NBF-1", { [board.url]: "open" }]]), T0);
  assert.equal(refreshed.entries[0].pullStates?.[board.url], "merged");
  assert.equal(events(refreshed).length, 1, "and no second merged event follows");
});

test("HEY-287: a pull request recorded closed follows the tracker when it is reopened", async () => {
  const board = await hintedBoard();
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "closed";
  await board.deliver({ action: "closed" });
  assert.equal(board.entry().pullStates?.[board.url], "closed");
  const reopened = recordPullStates(board.fixture.store.get(), new Map([["NBF-1", { [board.url]: "open" }]]), T0);
  assert.equal(reopened.entries[0].pullStates?.[board.url], "open");
});

test("HEY-287: a pull request closed and opened again is read again and recorded open, though the board no longer counts it open", async () => {
  const board = await hintedBoard();
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "closed";
  await board.deliver({ action: "closed" });
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "open";
  await board.deliver({ deliveryId: "d-2", action: "reopened" });
  assert.equal(board.entry().pullStates?.[board.url], "open");
});

test("HEY-287: a reopen that arrives while the close is being read is read after it", async () => {
  const made = asked();
  made.hint([on(1, null, "closed")]);
  made.hint([on(1, null, "reopened")]);
  assert.deepEqual(made.merges, [url(1)]);
  made.finishMerge();
  await settled();
  assert.deepEqual(made.merges, [url(1), url(1, "O/R")]);
});

test("HEY-287: a merge recorded while a reopened pull request is being read is not taken back", async () => {
  const board = await hintedBoard();
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "closed";
  await board.deliver({ action: "closed" });
  present(board.host.pullAt(board.url), "the pull request at the board's url").state = "open";
  const read = board.host.readPullMerge.bind(board.host);
  board.host.readPullMerge = async (url: string) => {
    const stale = await read(url);
    const queue = board.fixture.store.get();
    board.fixture.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, pullStates: { [url]: "merged" } })) });
    return stale;
  };
  await board.deliver({ deliveryId: "d-2", action: "reopened" });
  assert.equal(board.entry().pullStates?.[board.url], "merged");
});

test("HEY-287: with an old heartbeat the source says so once, the stored delivery still reads, and the poll reads as it does today", async () => {
  const board = await hintedBoard({ green: false });
  board.clock.now = T0 + 120_000;
  await board.look();
  await board.look();
  assert.equal(board.logged.filter((said) => said.includes("heartbeat is 120 s old")).length, 1);
  await board.deliver({});
  assert.equal(board.reads("refreshPull"), 1);
  present(board.host.pullAt(board.url), "the pull request at the board's url").settled = true;
  await board.pool.startGreenReviewers();
  assert.equal(board.reviewer.started.length, 1);
  board.beat(board.clock.now);
  await board.look();
  assert.equal(board.logged.filter((said) => said.includes("up again")).length, 1);
});

/** A file declaring `host` in a temporary folder, and the source the board takes from it. */
async function sourceFor(host: Record<string, unknown>) {
  const home = temporaryDirectory("change-hints-host-");
  const path = join(home, "host.json");
  writeFileSync(path, JSON.stringify(host));
  const logged: string[] = [];
  return { source: await changeHintSourceOf({ env: { ATOMAUT_HOST: path }, stateDir: home, home, log: (said) => { logged.push(said); } }), logged };
}

test("HEY-287: a host with no receiver starts no source, and one with a webhook receiver does", async () => {
  for (const events of [undefined, { source: "poll" }]) {
    const found = await sourceFor(events === undefined ? {} : { events });
    assert.equal(found.source.name, "poll");
  }
  const webhook = await sourceFor({ stateDir: "/tmp/state", events: { source: "webhook", receiver: { port: 9000, secretPath: "/tmp/secret", tunnel: "tailscale" } } });
  assert.equal(webhook.source.name, "webhook");
  assert.deepEqual(webhook.logged, []);
});

test("HEY-287: an events block that cannot be read is said, and the board polls", async () => {
  const refused = await sourceFor({ events: { source: "webhook" } });
  assert.equal(refused.source.name, "poll");
  assert.match(refused.logged[0], /events\.receiver/);
});

test("HEY-287: a delivery becomes the hint the table names, or none", () => {
  const kind = (event: string, action: string | null) => hintOf(line({ event, action }))?.kind ?? null;
  assert.deepEqual([kind("pull_request", "closed"), kind("pull_request", "opened"), kind("pull_request_review", "submitted")], ["closed", "pull", "pull"]);
  assert.deepEqual([kind("issue_comment", "created"), kind("issues", "edited")], ["issue", "issue"]);
  assert.deepEqual([kind("check_run", "completed"), kind("check_suite", "requested"), kind("workflow_run", "in_progress"), kind("merge_group", "checks_requested")], ["check", null, null, null]);
  assert.equal(kind("pull_request", "reopened"), "reopened");
  assert.equal(hintOf(line({ repo: null })), null);
  assert.equal(hintOf(line({ number: null })), null);
});

/** The reads a set of hints asks for, over `open` pull requests. */
function asked() {
  const reads: string[][] = [];
  const merges: string[] = [];
  const windows: LaterWindow[] = [];
  let finish: Stop | undefined;
  const hint = readRequests({
    reads: { openPulls: () => OPEN, recordStanding: (url) => new Promise<void>((resolve) => { merges.push(url); finish = resolve; }), readPulls: async (urls) => void reads.push([...urls]) },
    log: noop,
    later: (run, ms) => { windows.push({ run, ms }); },
  });
  return { hint, reads, merges, windows, finishMerge: () => finish?.() };
}

/** A function that ignores what it is given and returns nothing. */
const noop = (): undefined => undefined;

/** A clock that reads the fixture's first instant. */
const clockAtT0 = (): number => T0;

/** A timer that returns a stop that does nothing. */
const stopperOf = (): Stop => noop;

const url = (number: number, repository = "o/r") => `https://github.com/${repository}/pull/${number}`;
const OPEN: HeldPull[] = [{ url: url(1), heads: ["a"] }, { url: url(2), heads: ["b"] }];
const on = (number: number | null, sha: string | null = null, kind: "pull" | "check" | "issue" | "closed" | "reopened" = "pull") => ({ kind, repo: "O/R", number, sha });

test("HEY-287: the first hint for a repository reads at once, and those within 20 seconds join one read at the end", () => {
  const made = asked();
  made.hint([on(1)]);
  made.hint([on(2)]);
  made.hint([on(2)]);
  assert.equal(made.reads.length, 1);
  assert.equal(made.windows[0].ms, READ_WINDOW_MS);
  made.windows[0].run();
  assert.deepEqual(made.reads.map((read) => read.length), [1, 1]);
  made.windows[1].run();
  assert.equal(made.reads.length, 2, "a window with nothing waiting reads nothing");
  made.hint([on(1)]);
  assert.equal(made.reads.length, 3, "and the next hint reads at once");
});

test("HEY-287: a check with no number reads the pull request whose head it checked, else the repository", () => {
  const byHead = asked();
  byHead.hint([on(null, "b", "check")]);
  assert.deepEqual(byHead.reads, [[url(2).toLowerCase()]]);
  const byRepository = asked();
  byRepository.hint([on(null, "zz", "check")]);
  assert.deepEqual(byRepository.reads, [[url(1), url(2)]]);
});

test("HEY-287: an issue number the board holds no pull request of, and a repository it holds none in, are passed over", () => {
  const made = asked();
  made.hint([on(9, null, "issue"), { kind: "pull", repo: "o/other", number: 1, sha: null }]);
  assert.deepEqual(made.reads, []);
});

test("HEY-287: a merge read is not held back, and one pull request is asked once while its read is under way", async () => {
  const made = asked();
  made.hint([on(1)]);
  made.hint([on(1, null, "closed"), on(2, null, "closed"), on(1, null, "closed")]);
  assert.deepEqual(made.merges, [url(1), url(2)]);
  made.finishMerge();
  await settled();
  made.hint([on(2, null, "closed")]);
  assert.deepEqual(made.merges, [url(1), url(2), url(2)]);
});
