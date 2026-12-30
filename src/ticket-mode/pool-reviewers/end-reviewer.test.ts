/**
 * HEY-559: a review that ends takes what it started with it, at once and not at the minute pass. Each case is a pool over a fake reviewer and a fake host: the reviewer's scope holds a command it detached, the pane list is
 * the case's, and what was stopped is what the fake `StopUnit` was asked. Only the pool's own methods are used.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { realOriginRun, reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import type { ScopeSeams, SliceScope } from "../run-scope/scope.types.ts";
import { fakeHost, inHerdr } from "../run-scope/scope-fixture.ts";

const HEAD = "a1".repeat(20);
const NEXT_HEAD = "b2".repeat(20);
const SEAT = "reviewer-11";
const SLICE = "/user.slice/agent-org-runs.slice";
const OWN = "agent-org-run-reviewer_11-1797856724574.scope";
const COMMAND = "agent-org-run-reviewer_11-cmd-1797856800000123.scope";
const NEXT = "agent-org-run-reviewer_11-1797856900000.scope";
const OTHER = "agent-org-run-reviewer_12-1797856724574.scope";
const FAILURE = { result: "oom-kill", peakBytes: 2, capBytes: 2 };

/** A board whose reviewer of pull request 11 has been started, in the seat `reviewer-11`, with a command detached from it. `panes` are the scopes the open panes' shells are in. */
async function board() {
  await reviewerPostsAs(REVIEWER_LOGIN);
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false } });
  const repository = present(reviewedRepositoriesOf(fixture.settings.clones, await warmOrigins(fixture.settings.clones, realOriginRun)).find((each) => each.endsWith("/nbl-ui-netbox")), "the reviewed repository");
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(repository, 11, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome }] });
  const heads = new Map<string, string>();
  const listed = [OWN, COMMAND, OTHER];
  const panes = new Set([OWN, OTHER]);
  const stopped: string[] = [];
  const unreadable = { panes: false };
  const failed = new Set<string>();
  const scopeSeams: ScopeSeams = {
    ...fakeHost({}).seams,
    isLoaded: async () => false,
    read: (path) => (path.endsWith("/cgroup") ? `0::${SLICE}/${[...panes][Number(present(/\d+/.exec(path), "the pid in the path")[0]) - 4000]}\n` : inHerdr().cgroup),
    busctl: async (commandArguments) => {
      const at = commandArguments.indexOf("StopUnit");
      if (at === -1) return;
      stopped.push(commandArguments[at + 2]);
      listed.splice(listed.indexOf(commandArguments[at + 2]), 1);
    },
    scopes: async (): Promise<SliceScope[]> => listed.map((name) => ({ name, processes: 2, sessions: [fixture.settings.herdrSession], ...(failed.has(name) && { failed: FAILURE }) })),
  };
  const herdrAsync = async (commandArguments: readonly string[]): Promise<string> => {
    if (commandArguments.includes("process-info")) return JSON.stringify({ result: { process_info: { shell_pid: 4000 + Number(commandArguments[commandArguments.indexOf("--pane") + 1]) } } });
    if (!commandArguments.includes("pane") || !commandArguments.includes("list")) return fixture.herdr.run([...commandArguments]);
    if (unreadable.panes) throw new Error("herdr is not answering");
    return JSON.stringify({ result: { panes: [...panes].map((_scope, at) => ({ pane_id: String(at) })) } });
  };
  const { start } = reviewer;
  Object.assign(reviewer, {
    start: async (...given: Parameters<typeof start>) => {
      const answer = await start(...given);
      heads.set(SEAT, given[0].head);
      return "refusal" in answer ? answer : { ...answer, label: SEAT };
    },
  });
  const pool = fixture.restart({ codeHost: host, reviewer, runScopes: scopeSeams, herdrAsync, reviewerHeads: heads });
  await pool.review(url, { restart: false });
  const ref = { pr: url, head: HEAD };
  const pull = present(host.pullAt(url), "the seeded pull request");
  const posted = () => Object.assign(pull, { reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: pull.head, at: Date.now() }] });
  const turnEnds = () => reviewer.wrote(ref, null);
  const { close } = reviewer;
  Object.assign(reviewer, {
    close: async (...given: Parameters<typeof close>) => {
      const answer = await close(...given);
      if (!("refusal" in answer) && answer.state !== "busy") panes.delete(OWN);
      return answer;
    },
  });
  return { pool, url, ref, pull, reviewer, panes, listed, stopped, unreadable, failed, posted, turnEnds };
}

test("a review whose verdict is posted ends its own scope and its command's as its reviewer closes, and no other reviewer's", async () => {
  const run = await board();
  run.panes.delete(OTHER);
  run.posted();
  run.turnEnds();
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});

test("a close answered busy ends nothing, though no pane holds the reviewer's scopes", async () => {
  const run = await board();
  run.posted();
  run.turnEnds();
  run.panes.delete(OWN);
  Object.assign(run.reviewer, { close: async () => ({ state: "busy" }) });
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.stopped, []);
});

test("a scope of the review that failed is left to the pass of each minute, which records why", async () => {
  const run = await board();
  run.panes.delete(OWN);
  run.failed.add(COMMAND);
  Object.assign(run.pull, { state: "MERGED" });
  await run.pool.releaseReviewers();
  assert.deepEqual(run.stopped, [OWN]);
});

test("a start that is refused ends nothing of the reviewer it would have replaced", async () => {
  const run = await board();
  run.panes.delete(OWN);
  Object.assign(run.reviewer, { start: async () => ({ refusal: "no seat" }) });
  Object.assign(run.pull, { head: NEXT_HEAD });
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.stopped, []);
});

test("a reviewer still working is busy and nothing is ended; once its pane is gone, the close ends it", async () => {
  const run = await board();
  run.posted();
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.stopped, []);
  run.panes.delete(OWN);
  Object.assign(run.reviewer, { close: async () => ({ state: "gone" }), live: async () => false });
  await run.pool.releaseReviewers();
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});

test("a merged pull request's reviewer is retired, and its scopes are ended", async () => {
  const run = await board();
  run.panes.delete(OWN);
  Object.assign(run.pull, { state: "MERGED" });
  await run.pool.releaseReviewers();
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});

test("a restart by hand ends the scopes of the reviewer it retires, and spares the new one's", async () => {
  const run = await board();
  const { retire, start } = run.reviewer;
  Object.assign(run.reviewer, {
    retire: async (...given: Parameters<typeof retire>) => { run.panes.delete(OWN); return retire(...given); },
    start: async (...given: Parameters<typeof start>) => { run.panes.add(NEXT); run.listed.push(NEXT); return start(...given); },
  });
  await run.pool.review(run.url, { restart: true });
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});

test("a reviewer replaced at a new head has the earlier scopes ended by the start, and the new one's spared", async () => {
  const run = await board();
  const { start } = run.reviewer;
  Object.assign(run.reviewer, {
    start: async (...given: Parameters<typeof start>) => { run.panes.delete(OWN); run.panes.add(NEXT); run.listed.push(NEXT); return start(...given); },
  });
  Object.assign(run.pull, { head: NEXT_HEAD });
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});

test("a refused close ends nothing, and so does a review whose panes cannot be read", async () => {
  const refused = await board();
  refused.posted();
  refused.panes.delete(OWN);
  Object.assign(refused.reviewer, { close: async () => ({ refusal: "no close" }) });
  await refused.pool.reviewNewHeads();
  assert.deepEqual(refused.stopped, []);
  const blind = await board();
  blind.posted();
  blind.turnEnds();
  blind.unreadable.panes = true;
  await blind.pool.reviewNewHeads();
  assert.deepEqual(blind.stopped, []);
});

test("a first review whose verdict is posted is asked to close while the port still calls it working, so herdr's own reading of the pane decides", async () => {
  const run = await board();
  run.posted();
  let asked = 0;
  Object.assign(run.reviewer, { settled: async () => "working", close: async () => { asked += 1; return { state: "busy" }; } });
  await run.pool.reviewNewHeads();
  assert.equal(asked, 1);
});

test("a scope of the reviewer's unit that an open pane is still in is spared when the review ends", async () => {
  const run = await board();
  run.panes.delete(OWN);
  run.panes.add(NEXT);
  run.listed.push(NEXT);
  Object.assign(run.pull, { state: "MERGED" });
  await run.pool.releaseReviewers();
  assert.deepEqual(run.stopped, [OWN, COMMAND]);
});
