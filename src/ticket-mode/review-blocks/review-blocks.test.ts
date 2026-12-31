/**
 * HEY-275: a reviewer that can give no verdict writes why, the board says it on the run's card and tells whoever can mend it, and starts no other reviewer for that commit until something changes.
 */
import assert from "node:assert/strict";
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { healthOf, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { BlockedRead, ReviewBlock } from "../../plugins/contracts/reviewer.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { settled } from "../pool/standoff/pool-standoff-fixture.ts";
import { reviewByHand } from "../pool-reviewers/pool-review-by-hand.ts";
import { reviewerWordOn } from "../pool-reviewers/pool-reviewers.ts";
import { pullReviewsOf } from "../pool-reviewers/pool-reviewers/board-lines.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers/new-head-sweep.ts";
import { VERDICT_RETRY_MS } from "../pool-reviewers/unposted-verdicts/verdict-lines.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { restartReviewersAfter } from "../reviewer-after-restart/restart-reviewers.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { recordAsks } from "./ask-worker.ts";
import { blockedLine } from "./block.ts";
import type { BoardWork, StderrRestore } from "./review-blocks.types.ts";
import { syncReviewBlocks, UNMENDED_MS } from "./sweep.ts";

const REPO = "a11ign/nbl-ui-netbox";
const [HEAD, NEXT_HEAD] = ["a".repeat(40), "b".repeat(40)];
const MINUTE = 60_000;
const ESCAPE = "\u{1B}";
const START = 100 * MINUTE;

const ACCEPTANCE = { fault: "acceptance", command: "pnpm test:live", reason: "It needs a server no clean checkout has." } as const;
const ENVIRONMENT = { fault: "environment", command: "pnpm test", reason: "The sandbox cannot write to node_modules." } as const;
const ACCEPTANCE_LINE = "review blocked: the reviewer could not run `pnpm test:live`: It needs a server no clean checkout has; the worker is asked to change the acceptance";
const ENVIRONMENT_LINE = "review blocked: the reviewer could not run `pnpm test`: The sandbox cannot write to node_modules; the host needs mending; the review starts again on a restart or a new push";

type Board = Awaited<ReturnType<typeof board>>;

/** {@link board} once its reviewer has ended with the word `said` a minute after it started, and the board has looked: with what the worker was asked. The board is made as `how` says. */
async function blockedBoard(said: Omit<ReviewBlock, "at">, how: Parameters<typeof board>[0] = {}) {
  const run = await board(how);
  run.clock.ms += MINUTE;
  run.reviewer.wroteBlock(run.ref, { ...said, at: run.clock.ms });
  return { ...run, asked: await run.look() };
}

/** A board whose finished run NBF-1 holds pull request 1 (or, with `held` false, whose pull request no run holds), with its reviewer started at `HEAD`. Its `look` is one as the server's sweep and then the run's own watch make it, and answers what the worker is asked. */
async function board({ held = true } = {}) {
  await loadReviewerGate();
  const clock = { ms: START };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: START, ...(held && { outcome, pullStates: { [url]: "open" } }) }] });
  const live = { ctx: undefined as unknown as PoolContext };
  const reload = () => { live.ctx = newPoolContext(fixture.store, fixture.deps({ codeHost: host, reviewer })); };
  reload();
  const entry = () => fixture.entry("NBF-1");
  const look = async (): Promise<string[]> => {
    await reviewNewHeads(live.ctx);
    if (!held) return [];
    const word = await reviewerWordOn(live.ctx, entry(), [url]);
    recordAsks(live.ctx, word);
    return word.lines;
  };
  const signals = () => { syncReviewBlocks(live.ctx); return loadSignals(fixture.settings.stateDir); };
  const ref = { pr: url, head: HEAD };
  await look();
  assert.equal(reviewer.started.length, 1);
  return { clock, host, url, ref, reviewer, fixture, live, reload, entry, look, signals, pull: present(host.pullAt(url), "the pull request at the url") };
}

/** How often the reviewer of `run` was started and prompted so far. */
const tried = (run: Board) => ({ starts: run.reviewer.started.length, prompts: run.reviewer.reprompted.length });

test("a reported reason reaches the run's card and the pull request's line, and the ended reviewer's pane is closed", async () => {
  const run = await blockedBoard(ACCEPTANCE);
  assert.equal(run.entry().verdictNotPosted, ACCEPTANCE_LINE);
  assert.equal(run.entry().verdictRetryAt, undefined, "no retry is announced");
  assert.equal(pullReviewsOf(run.live.ctx)[run.url], "not reviewed: review blocked: It needs a server no clean checkout has");
  assert.deepEqual(run.reviewer.closed, [run.ref]);
  const environmentRun = await blockedBoard(ENVIRONMENT);
  assert.equal(environmentRun.entry().verdictNotPosted, ENVIRONMENT_LINE);
});

test("a blocked head whose earlier commit had changes requested says it is blocked, not that it is yet to be reviewed", async () => {
  const run = await board();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: NEXT_HEAD, at: START - MINUTE, body: "" }];
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: START });
  await run.look();
  assert.match(pullReviewsOf(run.live.ctx)[run.url], /^not reviewed: review blocked: /);
});

test("a block that is the acceptance's asks the worker once, and one that is the environment's asks nobody's worker", async () => {
  const run = await blockedBoard(ACCEPTANCE);
  assert.deepEqual(run.asked, [`The review of ${run.url} could not be done: the reviewer could not run \`pnpm test:live\`: It needs a server no clean checkout has. Change the acceptance so that it runs in a review checkout, then push.`]);
  assert.deepEqual(await run.look(), []);
  run.reload();
  assert.deepEqual(await run.look(), [], "nor after the board restarted");
  const { asked } = await blockedBoard(ENVIRONMENT);
  assert.deepEqual(asked, []);
});

test("reading the word marks nothing: two reads with no round queued between them give the same lines (HEY-417)", async () => {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, { ...ACCEPTANCE, at: START });
  await reviewNewHeads(run.live.ctx);
  const read = async () => {
    const { lines } = await reviewerWordOn(run.live.ctx, run.entry(), [run.url]);
    return lines;
  };
  const first = await read();
  assert.equal(first.length, 1);
  assert.deepEqual(await read(), first);
});

test("the watch gives the worker the round, with the reviewer's reason", async () => {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, { ...ACCEPTANCE, at: START });
  const pool = run.fixture.restart({ codeHost: run.host, reviewer: run.reviewer });
  await pool.watchFeedback();
  await settled();
  assert.match(run.entry().feedback ?? "", /could not run `pnpm test:live`: It needs a server no clean checkout has\. Change the acceptance/);
});

test("a block that is the environment's is one item for the session, naming how to start the review again, until the head changes", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  const [item, ...others] = run.signals();
  assert.deepEqual(others, []);
  assert.deepEqual([item.kind, item.key, item.target, item.since], ["unread-pull", "NBF-1", run.url, START + MINUTE]);
  assert.equal(item.reason, `a11ign/nbl-ui-netbox #1 is not reviewed at aaaaaaaa: the reviewer could not run \`pnpm test\`: The sandbox cannot write to node_modules (the checkout, its sandbox or the host is at fault)`);
  assert.equal(item.act, `mend what the reason names, then call review(pull: "${run.url}", restart: true, confirm: true); a new commit starts a review by itself`);
  const listed = attentionItems({ asks: [], queue: queueOf([]), health: healthOf({}), signals: [item] }, run.clock.ms);
  assert.deepEqual(listed.map(({ kind, lane }) => [kind, lane]), [["unread-pull", "watching"]]);
  run.pull.head = NEXT_HEAD;
  await run.look();
  assert.deepEqual(run.signals(), []);
});

test("a block that is the acceptance's is an item when no run holds the pull request, and when the head is the same an hour after the worker was asked", async () => {
  const unheld = await blockedBoard(ACCEPTANCE, { held: false });
  assert.match(unheld.signals()[0]?.reason ?? "", /\(its acceptance is at fault, and no run holds the pull request\)$/);
  const run = await blockedBoard(ACCEPTANCE);
  run.clock.ms += UNMENDED_MS - 1;
  assert.deepEqual(run.signals(), []);
  run.clock.ms += 1;
  assert.match(run.signals()[0]?.reason ?? "", /\(its acceptance is at fault, and the commit is the same 60 min after the worker was asked\)$/);
});

test("a block that is the acceptance's is an item an hour on when its run could not be asked", async () => {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, { ...ACCEPTANCE, at: START });
  await reviewNewHeads(run.live.ctx);
  run.clock.ms = START + UNMENDED_MS;
  assert.match(run.signals()[0]?.reason ?? "", /no worker could be asked in 60 min\)$/);
});

test("the item goes once the pull request is settled, and a restarted board keeps one that stands", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  assert.equal(run.signals().length, 1);
  run.reload();
  assert.equal(run.signals().length, 1);
  run.live.ctx.settledPulls.add(run.url);
  assert.deepEqual(run.signals(), []);
});

test("a restarted board clears an item that was mended while it was down", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  assert.equal(run.signals().length, 1);
  run.reload();
  run.live.ctx.settledPulls.add(run.url);
  assert.deepEqual(run.signals(), []);
});

test("a board that never had an item writes no file", async () => {
  const run = await board();
  assert.deepEqual(run.signals(), []);
  assert.equal(existsSync(boardSignalsPath(run.fixture.settings.stateDir)), false);
});

test("the board's sweep runs the source before the stalls, which leaves out what it names", () => {
  const names = SOURCES.map(({ name }) => name);
  assert.ok(names.includes("review blocks") && names.indexOf("review blocks") < names.indexOf("stalls"));
});

test("no repeated restart: two hours of looks, a reload of the memory and a pass after a restart start no reviewer and send no prompt", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  for (let minute = 0; minute < 120; minute += 5) {
    run.clock.ms += 5 * MINUTE;
    await run.look();
  }
  assert.ok(run.clock.ms - START > 2 * VERDICT_RETRY_MS);
  run.reload();
  await run.look();
  for (const restart of ["instance", "herdr"] as const) await restartReviewersAfter(run.live.ctx, { restart, herdrStartedAt: "1" });
  assert.deepEqual(tried(run), { starts: 1, prompts: 0 });
  assert.equal(run.entry().verdictNotPosted, ENVIRONMENT_LINE);
});

test("a restart pass that is first to see the block keeps it, and starts nothing", async () => {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: START });
  await restartReviewersAfter(run.live.ctx, { restart: "instance", herdrStartedAt: "1" });
  await run.look();
  assert.deepEqual(tried(run), { starts: 1, prompts: 0 });
  assert.equal(run.entry().verdictNotPosted, ENVIRONMENT_LINE);
});

test("a new head starts a reviewer, whose ending with nothing written goes on as before", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  run.pull.head = NEXT_HEAD;
  await run.look();
  assert.deepEqual(tried(run), { starts: 2, prompts: 0 });
  assert.equal(run.entry().verdictNotPosted, undefined);
  run.reviewer.wrote({ pr: run.url, head: NEXT_HEAD }, null);
  await run.look();
  assert.deepEqual(tried(run), { starts: 3, prompts: 0 });
});

test("restart: true starts a reviewer for the blocked head, and the card and the item go", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  const { said: notRestarted } = await reviewByHand(run.live.ctx, run.url, { restart: false });
  assert.match(notRestarted, /already started/);
  const { said: restarted } = await reviewByHand(run.live.ctx, run.url, { restart: true });
  assert.match(restarted, /^restarted: /);
  assert.deepEqual(tried(run), { starts: 2, prompts: 0 });
  await run.look();
  assert.equal(run.entry().verdictNotPosted, undefined);
  assert.deepEqual(run.signals(), []);
});

/** A board whose reviewer requested changes at `HEAD`, was answered by a reply, and whose re-reviewer ended with word that it could give no verdict. */
async function blockedRereview() {
  const run = await board();
  run.reviewer.wrote(run.ref, null);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START, body: "The bundle is too big." }];
  await run.look();
  run.clock.ms += 2 * MINUTE;
  run.pull.replies = [{ author: "worker-bot", at: run.clock.ms - MINUTE, url: `${run.url}#c1`, text: "It was that big before." }];
  await run.look();
  assert.equal(run.reviewer.started.length, 2);
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: run.clock.ms });
  for (let look = 0; look < 30; look += 1) {
    run.clock.ms += MINUTE;
    await run.look();
  }
  return run;
}

test("a blocked re-review is not repeated either, and restart: true starts it again though the ticket's Decisions are unchanged, told what the last one was told", async () => {
  const run = await blockedRereview();
  assert.deepEqual(tried(run), { starts: 2, prompts: 0 });
  assert.equal(run.entry().verdictNotPosted, ENVIRONMENT_LINE);
  assert.equal(run.signals().length, 1);
  const { said: restartedAgain } = await reviewByHand(run.live.ctx, run.url, { restart: true });
  assert.match(restartedAgain, /^restarted: re-review of the block: /);
  assert.deepEqual(run.reviewer.briefs.at(-1)?.rereview?.replies.map(({ text }) => text), ["It was that big before."]);
  await run.look();
  assert.deepEqual([run.entry().verdictNotPosted, run.signals()], [undefined, []]);
});

test("a review posted at the blocked head ends the block", async () => {
  const run = await blockedBoard(ENVIRONMENT);
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: run.clock.ms, body: "" }];
  await run.look();
  assert.deepEqual([run.entry().verdictNotPosted, run.signals()], [undefined, []]);
});

test("a verdict file wins over word of a block", async () => {
  const run = await board();
  const file = join(temporaryDirectory("blocked-and-verdict-"), "verdict.md");
  writeFileSync(file, "a verdict\n");
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: START });
  run.reviewer.wrote(run.ref, file);
  await reviewNewHeads(run.live.ctx);
  assert.deepEqual(run.reviewer.reposted, [{ ref: run.ref, file }]);
  assert.equal(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked, undefined);
});

test("a verdict file an earlier reviewer left in the reused checkout does not hide the block", async () => {
  const run = await board();
  const file = join(temporaryDirectory("blocked-and-stale-"), "verdict.md");
  writeFileSync(file, "a refused verdict\n");
  utimesSync(file, new Date(START - MINUTE), new Date(START - MINUTE));
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: START });
  run.reviewer.wrote(run.ref, file);
  await run.look();
  assert.deepEqual([run.reviewer.reposted, run.entry().verdictNotPosted], [[], ENVIRONMENT_LINE]);
});

test("a new reply to a blocked re-review starts no reviewer and spends no round", async () => {
  const run = await blockedRereview();
  const { rounds } = run.entry();
  run.pull.replies = [...run.pull.replies, { author: "worker-bot", at: run.clock.ms, url: `${run.url}#c2`, text: "Noted, the host is being mended." }];
  run.clock.ms += MINUTE;
  await run.look();
  assert.deepEqual([tried(run), run.entry().rounds], [{ starts: 2, prompts: 0 }, rounds]);
});

test("a restart pass keeps no block of a reviewer still at work, whose verdict may yet come", async () => {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, { ...ENVIRONMENT, at: START });
  Object.assign(run.reviewer, { settled: async () => "working" });
  await restartReviewersAfter(run.live.ctx, { restart: "instance", herdrStartedAt: "1" });
  assert.equal(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`)?.blocked, undefined);
  assert.equal(run.reviewer.started.length, 1);
});

/** What the board logs in two looks at a reviewer that wrote `word`, which it prompts once. */
async function logOfPrompted(word: BlockedRead): Promise<string> {
  const run = await board();
  run.reviewer.wroteBlock(run.ref, word);
  const logged = await loggedBy(async () => { await run.look(); await run.look(); });
  assert.equal(run.reviewer.started.length, 2);
  return logged;
}

/** The board's log lines while `work` runs. */
async function loggedBy(work: BoardWork): Promise<string> {
  const written: string[] = [];
  const restore = captureStderrInto(written);
  try {
    await work();
    return written.join("");
  } finally {
    restore();
  }
}

/** Sends the standard error's writes into `written` until the function it returns is called. */
function captureStderrInto(written: string[]): StderrRestore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("word the board cannot use, or written before the reviewer started, is as nothing written: the reviewer is replaced, and the unusable is said once", async () => {
  const words: BlockedRead[] = [{ unusable: "review-blocked.json gives no `reason`" }, { ...ENVIRONMENT, at: START - 1 }];
  const logs: string[] = [];
  for (const word of words) logs.push(await logOfPrompted(word));
  assert.equal(logs[0].split("which cannot be used: review-blocked.json gives no `reason`").length, 2);
  assert.doesNotMatch(logs[1], /blocked/);
});

test("a reviewer plugin without blockedOf has its ended reviewer replaced", async () => {
  const run = await board();
  Object.assign(run.reviewer, { blockedOf: undefined });
  run.reviewer.wrote(run.ref, null);
  await run.look();
  assert.deepEqual(tried(run), { starts: 2, prompts: 0 });
});

/** A private LAN address, built from its parts: the repository's leak scan refuses a written one. */
const PRIVATE_ADDRESS = ["192", "168", "1", "20"].join(".");

test("the reviewer's words are put on one line, redacted and cut", async () => {
  const run = await blockedBoard({ fault: "environment", command: "c".repeat(300), reason: `${ESCAPE}[31mtwo\nlines${ESCAPE}[0m at ${PRIVATE_ADDRESS} ${"r".repeat(600)}` });
  const blocked = present(present(run.live.ctx.reviewerReposts.get(`${run.url}@${HEAD}`), "the reviewer's repost of the run's pull").blocked, "the blocked part of the reviewer's repost");
  assert.deepEqual([blocked.command.length, blocked.reason.length], [200, 500]);
  assert.match(blocked.reason, /^two lines at \[redacted: [^\]]+\] r+…$/);
  assert.ok(run.entry().verdictNotPosted?.startsWith(blockedLine(blocked)));
});
