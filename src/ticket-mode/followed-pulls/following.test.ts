/** follow_pr: the board sees a pull request that no run opened through review, over the board's own routes, sweeps and hints */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { syncTicketlessPulls } from "../ticketless-pulls/sweep.ts";
import { changesAt, followBoard } from "./fixture.ts";
import type { Act } from "./following.types.ts";
import { RETRY_MS } from "./look.ts";
import { FOLLOWED_FILE } from "./store.ts";

const FAILED = { failing: ["gate", "lint"], failedAt: 1 };

test("a green followed pull request has its reviewer started at once, and once for each head", async () => {
  const run = await followBoard({ settled: true });
  const [status, { said }] = await run.follow();
  assert.deepEqual([status, said], [200, `following ${run.repo} #12 at h1: waits for its review`]);
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1"]);
  Object.assign(run.pull, { head: "h2", settled: false });
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1"], "the new head's checks still run");
  run.pull.settled = true;
  await run.sweep();
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1", "h2"]);
});

test("following twice is the same as once, and survives a restart", async () => {
  const run = await followBoard();
  await run.follow();
  const [, again] = await run.follow();
  assert.match(again.said ?? "", /^already following .+: waits for its checks: no check has reported$/);
  run.restartPool();
  const listed = await run.list();
  assert.deepEqual(listed.map(({ state }) => state), ["waits for its checks: no check has reported"]);
  run.pull.settled = true;
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1"]);
});

test("a delivery's hint about a followed pull request is read, in a repository where no run has one open", async () => {
  const run = await followBoard();
  await run.follow();
  assert.ok(run.pool.hintedReads().openPulls().some(({ url, heads }) => url === run.url && heads.includes("h1")));
  Object.assign(run.pull, { feedback: { conflicting: true } });
  await run.pool.hintedReads().readPulls([run.url]);
  assert.equal(run.items().length, 1);
});

testEach("it is followed no more, and its item goes, once it has ended", [
  { name: "merged", state: "merged" as const },
  { name: "closed", state: "closed" as const },
], async ({ state }) => {
  const run = await followBoard({ feedback: FAILED });
  await run.follow();
  assert.equal(run.items().length, 1);
  run.pull.state = state;
  const lines = await boardLogOf(() => run.sweep());
  assert.deepEqual([run.followed(), run.items()], [[], []]);
  assert.ok(lines.some((line) => line.includes(`#12 is followed no more: it is ${state}`)), lines.join(""));
});

/** The lines the board log takes about followed listings while `act` runs. */
async function listingLines(act: Act): Promise<string[]> {
  const lines = await boardLogOf(async () => { await act(); });
  return lines.filter((line) => line.includes("followed: listed"));
}

test("HEY-635: a red followed pull request is said in the log when it is first listed and when its item ends, by pull request and head", async () => {
  const run = await followBoard({ feedback: FAILED });
  const first = await listingLines(() => run.follow());
  assert.equal(first.length, 1);
  assert.match(first[0], /followed: listed: .+#12 at h1 is red: gate, lint/);
  assert.deepEqual(await listingLines(() => run.sweep()), [], "a listing is said once");
  Object.assign(run.pull, { feedback: {} });
  const ended = await listingLines(() => run.sweep());
  assert.equal(ended.length, 1);
  assert.match(ended[0], /followed: listed no more: .+#12 at h1 is red/);
});

test("stop ends it, takes its item away, and starts nothing after", async () => {
  const run = await followBoard({ feedback: FAILED });
  await run.follow();
  assert.deepEqual(await run.follow({ stop: true }), [200, { said: `${run.repo} #12 is followed no more` }]);
  assert.deepEqual([run.followed(), run.items()], [[], []]);
  assert.deepEqual(await run.follow({ stop: true }), [200, { said: `${run.repo} #12 was not followed: nothing was changed` }]);
});

testEach("what waits on a person is one item under needs you, and goes when its cause ends", [
  { name: "red checks, by name", over: { feedback: FAILED }, mended: { feedback: {} }, words: "is red: gate, lint" },
  { name: "a conflict", over: { base: "main", feedback: { conflicting: true } }, mended: { feedback: {} }, words: "conflicts with main" },
  { name: "changes requested, with the first sentence", over: { reviews: [changesAt("h1", "**Review of #12 at `h1`, by reviewer-1: not convinced**\n\n1. **The cache is never cleared.** It grows.\n")] }, mended: { head: "h2" }, words: "asks for changes: \"The cache is never cleared.\"" },
  { name: "a decision asked for, with the first sentence", over: { reviews: [{ ...changesAt("h1", "**Review of #12 at `h1`, by reviewer-1: needs a decision (CI run 41)**\n\nKeep the flag or drop it? Both readings hold.\n"), state: "COMMENTED" }] }, mended: { head: "h2" }, words: 'asks for a decision: "Keep the flag or drop it?"' },
], async ({ over, mended, words }) => {
  const run = await followBoard(over);
  await run.follow();
  const [item, ...others] = run.items();
  assert.deepEqual(others, []);
  assert.deepEqual([item.kind, item.lane, item.target, item.since], ["followed-pull", "needs-you", run.url, 1000]);
  assert.ok(item.reason.startsWith(`${run.repo} #12 at h1 `) && item.reason.endsWith(words), item.reason);
  run.clock.now = 2000;
  await run.sweep();
  assert.equal(run.items()[0].since, 1000, "it is as old as its cause");
  Object.assign(run.pull, mended);
  await run.sweep();
  assert.deepEqual(run.items(), []);
});

test("one that only waits, on its checks or its review, is no item", async () => {
  const run = await followBoard();
  await run.follow();
  assert.deepEqual(run.items(), []);
  run.pull.settled = true;
  await run.sweep();
  assert.deepEqual(run.items(), []);
});

test("a refused start is said in the list, and asked again only later or at a new head", async () => {
  const run = await followBoard({ settled: true });
  run.reviewer.refuseWith("the clone could not be fetched");
  const [, refused] = await run.follow();
  assert.match(refused.said ?? "", /: no reviewer started: .+the clone could not be fetched$/);
  run.reviewer.refuseWith(null);
  await run.sweep();
  assert.deepEqual(run.startedOn(), []);
  run.clock.now += RETRY_MS;
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1"]);
});

/** A host with half a GB free and one lease held, so that it is not a host with nothing under way, which always starts a reviewer. */
const fullHost = (): HostView => ({
  sample: hostSample({ at: 1000, availableBytes: 0.5 * GB + FLOOR }), state: { state: "calm", why: "nothing stalls", quiet: 0 }, peaks: {},
  ledger: [{ id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 }],
});

test("a review the host has no room for yet is logged as information, not as an error", async () => {
  const run = await followBoard({ settled: true, dependencies: { hostView: fullHost } });
  const lines = await boardLogOf(async () => {
    await run.follow();
    await run.sweep();
  });
  assert.deepEqual(run.startedOn(), []);
  assert.match(lines.join(""), /#12 at h1: .+no reviewer was started, since the host cannot take one now; .+ level=info$/m);
});

test("a read that fails keeps the item", async () => {
  const run = await followBoard({ feedback: FAILED });
  await run.follow();
  run.host.readPullFeedback = async () => null;
  await run.sweep();
  assert.equal(run.items().length, 1);
});

test("the board files no ticket and writes no ticketless item for a followed pull request", async () => {
  const run = await followBoard({ settled: true, reviews: [changesAt("h1", "Broken.")] });
  await run.follow();
  const calls: string[] = [];
  const source = { createTicket: async () => { calls.push("createTicket"); throw new Error("not in this test"); } };
  const context = { settings: { stateDir: run.stateDir, filing: { dailyCap: 10 } }, source, deps: {}, reviewer: run.reviewer, codeHost: run.host, store: run.fixture.store, now: () => 10_000_000 } as never;
  await syncTicketlessPulls(context, async () => [run.repo]);
  assert.deepEqual([calls, run.items().map(({ kind }) => kind)], [[], ["followed-pull"]]);
  writeFileSync(join(run.stateDir, FOLLOWED_FILE), "{}");
  await syncTicketlessPulls(context, async () => [run.repo]);
  assert.deepEqual(calls, [], "a record that cannot be read files no ticket either");
});

test("a pull request of a run of the board is refused, saying the board follows it, and a run that takes one ends its following", async () => {
  const run = await followBoard();
  const [status, { error }] = await run.follow({ pull: `${run.repo}#11` });
  assert.deepEqual([status, error], [409, `${run.repo} #11 belongs to NBF-1's run, so the board already follows it: nothing was changed`]);
  await run.follow();
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url: run.url }] } })) });
  await run.sweep();
  assert.deepEqual(run.followed(), []);
});

testEach("a request that cannot be followed is refused, and nothing is recorded", [
  { name: "another organisation", body: { pull: "https://github.com/someone-else/tool/pull/3" }, status: 400, words: /outside the board's organisation/ },
  { name: "no confirm", body: { confirm: false }, status: 400, words: /needs confirm: true/ },
  { name: "a stop that is no flag", body: { stop: "yes" }, status: 400, words: /stop must be true or false/ },
  { name: "no pull request's address", body: { pull: "12" }, status: 400, words: /pull must be/ },
], async ({ body, status, words }) => {
  const run = await followBoard();
  const answer = await run.follow(body);
  assert.equal(answer[0], status);
  assert.match(answer[1].error ?? "", words);
  assert.deepEqual(run.followed(), []);
});

test("one that is merged, or that cannot be read, is refused", async () => {
  const run = await followBoard({ state: "merged" });
  assert.deepEqual(await run.follow(), [409, { error: `${run.repo} #12 is merged, so there is nothing to follow` }]);
  const [status] = await run.follow({ pull: `${run.repo}#99` });
  assert.equal(status, 503);
  assert.deepEqual(run.followed(), []);
});

test("a record that cannot be read is said, never read as empty", async () => {
  const run = await followBoard();
  await run.follow();
  writeFileSync(join(run.stateDir, FOLLOWED_FILE), "{}");
  await assert.rejects(run.follow(), /is not a record of the followed pull requests/);
});
