/** HEY-141: the pass that reads a restart starts again the reviewers it left without a pane, by the board's own review path, and a pass with no restart starts none */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { reviewerRestartsOf } from "../reviewer-after-restart/restart-reviewers.ts";
import { loadReviewerGate, REVIEWER_LOGIN, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { resumeAfterRestart } from "./pool-resume.ts";
import type { PassStep, Restore } from "./pool-resume-reviewers.types.ts";
import type { RestartReads } from "./restart-reading.types.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";

/** A board with the reviewer on and pull request 1 open at `HEAD`, whose started reviewer is gone, and herdr's start as `held` says it. `over` replaces what the pool context is made with. */
async function board(over: Partial<Parameters<typeof newPoolContext>[1]> = {}) {
  await loadReviewerGate();
  const held = { herdr: "1" };
  const restartReads: RestartReads = { bootId: () => "boot-1", herdrStart: () => held.herdr };
  const fixture = poolFixture({ tickets: { reviewer: "atomic", drafts: false }, restartReads });
  const host = createFakeCodeHost();
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const context = newPoolContext(fixture.store, { settings: fixture.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: host,
    ...programStandIns(), hook: { node: "n", bin: "b" }, restartReads, reviewer, herdr: fixture.herdr.run, now: () => 100_000 , ...over});
  context.reviewerStarted.add(`${url}@${HEAD}`);
  const pass = (): Promise<string> => loggedBy(async () => {
    await resumeAfterRestart(context, new Map());
    await reviewerRestartsOf(context);
  });
  return { held, ctx: context, host, reviewer, url, pass };
}

/** What the board logs while `work` runs. */
async function loggedBy(work: PassStep): Promise<string> {
  const written: string[] = [];
  const restore = redirectStderr(written);
  try {
    await work();
    return written.join("");
  } finally {
    restore();
  }
}

/** Points the board's stderr at `written`, and returns what puts it back. */
function redirectStderr(written: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

const restartedLine = (url: string, restart: string, who = "reviewer") => new RegExp(`${url}: the ${who} for ${HEAD} lost its pane in the ${restart} restart, so a fresh reviewer was started at once`);

test("HEY-141: a restart pass starts the gone reviewer again, counted as a restart, and a pass with no restart starts none", async () => {
  const run = await board();
  const first = await run.pass();
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }]);
  assert.match(first, restartedLine(run.url, "instance"));
  assert.deepEqual(run.ctx.reviewerMemory.starts.map(({ restart }) => restart), [true], "the reviewer figures count it as a restart");
  run.reviewer.wrote({ pr: run.url, head: HEAD }, null);
  await run.pass();
  assert.equal(run.reviewer.started.length, 1, "no restart was read, so nothing is looked at");
  run.held.herdr = "2";
  const third = await run.pass();
  assert.equal(run.reviewer.started.length, 2);
  assert.match(third, restartedLine(run.url, "herdr"));
});

test("HEY-141: a restart starts again the re-review of a block it took, with the re-review's brief, while a person's restart still leaves the block alone", async () => {
  const run = await board();
  present(run.host.pullAt(run.url), "the pull request of the run").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 1000 }];
  run.ctx.reviewerRereviewed.add(`${run.url}@${HEAD}`);
  const answered = { replies: [{ author: "worker-bot", url: `${run.url}#c1`, text: "fixed in the description" }], body: [{ kind: "added" as const, text: "the description now says it" }] };
  run.ctx.reviewerMemory.looks.set(`${run.url}@${HEAD}`, { at: 2000, body: "", rereview: answered });
  await run.pass();
  const answer = await reviewByHand(run.ctx, run.url, { restart: true });
  assert.match(answer.said, /^already reviewed/);
  assert.equal(run.reviewer.started.length, 0, "neither the instance's start nor a person's restart starts a reviewer for a blocked head");
  run.held.herdr = String(Number(process.hrtime.bigint() / 1000n) - 50_000_000);
  const lines = await run.pass();
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }]);
  assert.deepEqual(run.reviewer.briefs[0]?.rereview, answered, "told what the lost re-review was told had answered the block");
  assert.deepEqual(run.ctx.reviewerMemory.looks.get(`${run.url}@${HEAD}`)?.rereview, answered, "and the new look keeps it, for a restart after this one");
  assert.match(lines, restartedLine(run.url, "herdr", "re-reviewer"));
});

test("HEY-141: a person's restart of a reviewer is not counted as a restart in the reviewer figures, as before", async () => {
  const run = await board();
  await reviewByHand(run.ctx, run.url, { restart: true });
  assert.deepEqual(run.ctx.reviewerMemory.starts.map(({ restart }) => restart), [false]);
});

test("HEY-141: a reviewer only the memory file knows of, one `ticket:review` started, is looked at after a restart too", async () => {
  const run = await board();
  run.ctx.reviewerStarted.delete(`${run.url}@${HEAD}`);
  writeReviewerMemory(run.ctx.reviewerFile, { ...run.ctx.reviewerMemory, heads: new Map(), started: new Set([`${run.url}@${HEAD}`]) });
  await run.pass();
  assert.equal(run.reviewer.briefs.length, 1);
});

test("HEY-145: a re-review the board starts again after a restart counts its own attempts, not those of the reviewer the restart took", async () => {
  const run = await board();
  const key = `${run.url}@${HEAD}`;
  present(run.host.pullAt(run.url), "the pull request of the run").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 1000 }];
  run.ctx.reviewerRereviewed.add(key);
  run.ctx.reviewerMemory.looks.set(key, { at: 2000, body: "", rereview: { replies: [{ author: "worker-bot", url: `${run.url}#c1`, text: "answered" }] } });
  run.ctx.reviewerReposts.set(key, { attempts: 2, reason: "no verdict", since: 2000 });
  await run.pass();
  run.held.herdr = String(Number(process.hrtime.bigint() / 1000n) - 50_000_000);
  await run.pass();
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }]);
  assert.equal(run.ctx.reviewerReposts.has(key), false);
  assert.equal(run.ctx.reviewerMemory.looks.get(key)?.at, 2000, "the re-review it stands in for keeps its look");
});

/** A host with `free` GB available and one lease held, so it is not one with nothing under way, which always starts one. */
const hostWith = (free: number): HostView => ({
  sample: hostSample({ at: 100_000, availableBytes: free * GB + FLOOR }),
  state: { state: "calm", why: "nothing stalls", quiet: 0 },
  ledger: [{ id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 }],
  peaks: {},
});

test("HEY-145: a re-review the board restarts when the host has no room keeps its look, and counts its own attempts once it starts", async () => {
  let free = 0.5;
  const run = await board({ hostView: () => hostWith(free) });
  const key = `${run.url}@${HEAD}`;
  present(run.host.pullAt(run.url), "the pull request of the run").reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 1000 }];
  run.ctx.reviewerRereviewed.add(key);
  run.ctx.reviewerMemory.looks.set(key, { at: 2000, body: "", rereview: { replies: [{ author: "worker-bot", url: `${run.url}#c1`, text: "answered" }] } });
  run.ctx.reviewerReposts.set(key, { attempts: 2, reason: "no verdict", since: 2000 });
  await run.pass();
  run.held.herdr = String(Number(process.hrtime.bigint() / 1000n) - 50_000_000);
  await run.pass();
  assert.deepEqual(run.reviewer.started, [], "no room");
  free = 64;
  await reviewNewHeads(run.ctx);
  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }]);
  assert.equal(run.ctx.reviewerMemory.looks.get(key)?.at, 2000);
  assert.equal(run.ctx.reviewerReposts.has(key), false);
});

const EARLIER_BLOCK = { author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: "h0", at: 1000 };

test("HEY-250: a restart that takes the re-review of a rebased head starts it again as a re-review, with what had answered the block, and keeps its look", async () => {
  const run = await board();
  const key = `${run.url}@${HEAD}`;
  present(run.host.pullAt(run.url), "the pull request of the run").reviews = [EARLIER_BLOCK];
  run.ctx.reviewerRereviewed.add(key);
  const answered = { replies: [{ author: "worker-bot", url: `${run.url}#c1`, text: "fixed in the description" }] };
  run.ctx.reviewerMemory.looks.set(key, { at: 2000, body: "", rereview: answered });
  await run.pass();

  assert.deepEqual(run.reviewer.started, [{ pr: run.url, head: HEAD }]);
  assert.deepEqual(run.reviewer.briefs[0]?.rereview, answered);
  assert.deepEqual(run.ctx.reviewerMemory.looks.get(key)?.rereview, answered);
});

test("HEY-250: a restart does not take a reviewer whose refusal over an earlier block still waits to be recorded as lost", async () => {
  const run = await board();
  const ref = { pr: run.url, head: HEAD };
  present(run.host.pullAt(run.url), "the pull request of the run").reviews = [EARLIER_BLOCK];
  run.ctx.reviewerMemory.looks.set(`${run.url}@${HEAD}`, { at: 2000, body: "" });
  await run.reviewer.start(ref);
  const file = join(temporaryDirectory("restart-refused-"), "refused-verdict.md");
  writeFileSync(file, `**Review of #1 at \`${HEAD}\`, by reviewer-1: not convinced (CI run 41)**\n\nStill over the limit.\n`);
  run.reviewer.wrote(ref, file);
  Object.assign(run.reviewer, { repostVerdict: async () => ({ refusal: "a second review at an equal patch", final: true }) });
  await run.pass();

  assert.equal(run.reviewer.started.length, 1, "only the one this test started");
});

test("HEY-550: a herdr restart starts again, once, a reviewer started before herdr that still reads working, and says why", async () => {
  const run = await board();
  await reviewByHand(run.ctx, run.url, { restart: false });
  await run.pass();
  run.ctx.reviewerMemory.starts.splice(0, run.ctx.reviewerMemory.starts.length, { key: `${run.url}@${HEAD}`, at: 100_000 - 600_000, restart: false });
  run.ctx.reviewerMemory.looks.set(`${run.url}@${HEAD}`, { at: 100_000 - 600_001, body: "" });
  run.held.herdr = String(Number(process.hrtime.bigint() / 1000n) - 50_000_000);
  const before = run.reviewer.started.length;
  const lines = await run.pass();
  assert.equal(run.reviewer.started.length, before + 1);
  assert.deepEqual(run.reviewer.retiredHow.at(-1), { stalled: true });
  assert.match(lines, new RegExp(`${run.url}: the reviewer for ${HEAD} was started before the herdr restart, which ended its turn .its pane still read working., so a fresh reviewer was started at once`));
});
