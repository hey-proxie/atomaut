/** HEY-250: a head rebased with an equal patch, whose first reviewer is still `not convinced` and refused by the door, is recorded as a stand-off of the earlier commit's block, and its verdict is not retried */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { isStaleBlockNote, STALE_BLOCK_MINUTES } from "../../board-view/pull-reviews/stale-block.ts";
import { VERDICT_RETRY_MS } from "../../pool-reviewers/unposted-verdicts/verdict-lines.ts";
import { logOf } from "../../queue/run-log.ts";
import { readReviewerMemory, reviewerMemoryPath, writeReviewerMemory } from "../../reviewer-port/reviewer-port.ts";
import { STANDOFF_DECISION_FILE } from "../../round-limits/standoff-files.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool-herdr.ts";
import { clock, MINUTE, PLANNER, refusedFile, settled, standoffRun, trackerWith } from "./pool-standoff-fixture.ts";
import type { RebaseRunOptions, RefusalWord } from "./pool-standoff-rebase.types.ts";

const REPLY = "Rebased onto main; the finding is answered in the description.";
const DESCRIPTION = "Fix the toast.\n\n## Done-when\n\n- the toast reads right\n";
const CHANGED = `${DESCRIPTION}\n## Decisions (the chairman, 2026-10-26)\n\n* The 200 KB limit is dropped.\n`;

async function assertNotRecorded(word: RefusalWord, state: string): Promise<void> {
  const run = await rebased();
  run.pull.reviews = run.pull.reviews.map((review) => ({ ...review, state }));
  await run.refuse(word);

  assert.equal(run.events().length, 0, word);
  assert.equal(run.entry().standoff, undefined, word);
  assert.equal(run.memory().looks.get(run.key)?.refusedOver, undefined, word);
  assert.equal(run.reviewer.reposted.length, 1, `${word}: the verdict is still posted through the door`);
}

/** A block at `h1`, on a run made as `over` says, then a rebase with the same patch to `h2`, whose first reviewer has been started and, with `reply`, answered by the worker. */
async function rebased(over: RebaseRunOptions = {}, reply: string | null = REPLY) {
  const run = await standoffRun(over);
  const { pull, pool, reviewer, url } = run;
  const ref = { pr: url, head: "h2" };
  pull.head = "h2";
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 2, "the new head gets a reviewer");
  if (reply !== null) run.reply(reply);
  Object.assign(reviewer, { repostVerdict: async (_ref: unknown, file: string) => { reviewer.reposted.push({ ref, file }); return { refusal: "a second review at an equal patch", final: true }; } });
  const refuse = async (word: RefusalWord = "not convinced") => {
    const file = join(temporaryDirectory("rebase-verdict-"), "refused-verdict.md");
    writeFileSync(file, refusedFile(word).replace("`h1`", "`h2`"));
    utimesSync(file, new Date(clock.ms), new Date(clock.ms));
    reviewer.wrote(ref, file);
    await pool.reviewNewHeads();
  };
  const events = () => logOf(run.fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview");
  const memoryPath = reviewerMemoryPath(run.fixture.settings.stateDir);
  const memory = () => readReviewerMemory(memoryPath).memory;
  const sweepOnce = async (on: typeof pool) => {
    clock.ms += VERDICT_RETRY_MS + MINUTE;
    await on.reviewNewHeads();
    await settled();
  };
  const sweep = async (times = 3, on = pool) => {
    for (let turn = 0; turn < times; turn += 1) {
      await sweepOnce(on);
    }
  };
  const restartWith = (change: (kept: ReturnType<typeof memory>) => void = () => {}) => {
    const kept = memory();
    change(kept);
    writeReviewerMemory(memoryPath, kept);
    return run.fixture.restart({ codeHost: run.host, reviewer });
  };
  const key = `${url}@h2`;
  return { ...run, ref, key, refuse, events, memory, sweep, restartWith };
}

test("HEY-250: a `not convinced` refused after a rebase is recorded once: the event, the stand-off and one comment, naming the block's commit", async () => {
  const run = await rebased();
  await run.refuse();

  assert.equal(run.events().length, 1);
  const { standoff } = run.entry();
  assert.equal(standoff?.head, "h2");
  assert.equal(standoff?.blockAt, "h1");
  assert.equal(standoff?.stage, "open");
  assert.match(standoff?.reasons ?? "", /340 KB/);
  assert.equal(standoff?.review, "The bundle is over the plan's 200 KB limit.");
  assert.equal(standoff?.reply, REPLY);
  assert.equal(run.host.comments.posted.length, 1);
  assert.match(run.host.comments.posted[0].comment, /^rereview: still not convinced at `h2`\n/);
  assert.match(run.host.comments.posted[0].comment, /the block stays at `h1`: the head was rebased with the same patch/);
  assert.equal(run.memory().looks.get(run.key)?.refusedOver, "h1");
  assert.equal(await run.reviewer.live(run.ref), false, "the ended reviewer's seat is freed");

  await run.sweep();
  assert.equal(run.events().length, 1);
  assert.equal(run.host.comments.posted.length, 1);
});

test("HEY-250: no reviewer is started for the head again, no verdict is reposted, and no unposted line is shown", async () => {
  const run = await rebased({}, null);
  await run.refuse();
  await run.sweep();
  await run.pool.watchFeedback();
  await settled();

  assert.equal(run.reviewer.started.length, 2);
  assert.deepEqual(run.reviewer.reposted, []);
  assert.equal(run.entry().verdictNotPosted, undefined);
  assert.equal(run.memory().reposts.get(run.key), undefined);
});

test("HEY-250: a retry an older board saved for the head is dropped and starts nothing", async () => {
  const run = await rebased();
  const file = join(temporaryDirectory("rebase-verdict-"), "refused-verdict.md");
  writeFileSync(file, refusedFile("not convinced"));
  run.reviewer.wrote(run.ref, file);
  const pool = run.restartWith((kept) => kept.reposts.set(run.key, { attempts: 3, reason: "a second review at an equal patch", retryAt: clock.ms }));
  await run.sweep(3, pool);

  assert.equal(run.memory().reposts.get(run.key), undefined);
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-250: the stand-off is routed to the worker for a plain reply, which is told a rebase is no answer", async () => {
  const run = await rebased();
  await run.refuse();
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true });
  await run.pool.watchFeedback();

  assert.equal(run.entry().standoff?.stage, "worker");
  const feedback = run.entry().feedback ?? "";
  assert.match(feedback, /blocked .* at `h1`, and the head was rebased to `h2` with the same patch/);
  assert.match(feedback, /so that the patch changes\. A second reply with no change at this head is refused by the Stop hook .* Another rebase, or a merge of the base, is no answer/);
  assert.doesNotMatch(feedback, /The head has not changed/);
  await settled();
});

test("HEY-250: a reply that disputes a decision sends the stand-off to the deciding agent", async () => {
  const run = await rebased({}, "Plan cannot be met: the limit.");
  await run.refuse();
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true });
  await run.pool.watchFeedback();

  assert.equal(run.entry().standoff?.stage, "planner");
  await settled();
});

const QUOTED = "The bundle stays under 200 KB whatever it costs";

/**
 * Where the stand-off goes when the worker's reply quotes a Decisions line headed `who`.
 * @param who the name the entry is headed with
 */
async function stageForQuoteOf(who: string): Promise<string | undefined> {
  const description = `${DESCRIPTION}\n## Decisions (${who}, 2026-10-20)\n\n* ${QUOTED}\n`;
  const run = await rebased({ tracker: trackerWith(description), descriptions: { "NBF-1": description } }, `I followed this: ${QUOTED}`);
  await run.refuse();
  run.fixture.store.set({ ...run.fixture.store.get(), paused: true });
  await run.pool.watchFeedback();
  await settled();
  return run.entry().standoff?.stage;
}

test("HEY-52: a reply that quotes a person's decision disputes it, and one that quotes an automatic answer does not", async () => {
  assert.equal(await stageForQuoteOf("Ann"), "planner");
  assert.equal(await stageForQuoteOf("automatic answer"), "worker");
});

test("HEY-250: after an amended decision one re-review starts at the new head, briefed with the change, and a second refusal is recorded once more", async () => {
  const plan = "# Plan\n\n## Key decisions\n\n- The bundle stays under 200 KB.\n";
  const run = await rebased({ tickets: PLANNER, tracker: trackerWith(DESCRIPTION), plan }, "Plan cannot be met: the plan's 200 KB limit.");
  const directory = ticketDirectory(run.fixture.settings, "NBF-1");
  await run.refuse();
  await run.pool.watchFeedback();
  clock.ms += MINUTE;
  await run.pool.tick();
  await settled();
  clock.ms = Date.now() + MINUTE;
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "amended", reason: "The limit cannot be met." }));
  writeFileSync(join(directory, "plan", "NBF-1-0001-plan-first.md"), "# Plan\n\n## Key decisions\n\n- The bundle stays under 400 KB.\n\n## Decisions made without a person\n\n- Technical: 400 KB. Reason: the entry point is 300 KB.\n");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  run.fixture.status.set(herdrName("NBF-1"), "idle");
  await run.pool.tick();
  await settled();
  await run.pool.reviewNewHeads();

  assert.equal(run.reviewer.started.length, 3);
  assert.ok(run.reviewer.briefs.at(-1)?.rereview?.planDecisions?.some(({ text }) => text.includes("400 KB")));
  assert.equal(run.reviewer.briefs.at(-1)?.rereview?.askedDecision, undefined, "it answers a block");

  clock.ms += MINUTE;
  await run.refuse();
  assert.equal(run.events().length, 2);
  assert.equal(run.host.comments.posted.length, 2);
  await run.sweep();
  assert.equal(run.reviewer.started.length, 3);
});

test("HEY-250: a re-review at the new head that ends with no verdict keeps its answers, and the earlier refused file is not posted", async () => {
  const run = await rebased({ tracker: trackerWith(DESCRIPTION), descriptions: { "NBF-1": DESCRIPTION } });
  await run.refuse();
  clock.ms = Date.now() + MINUTE;
  await run.decide(CHANGED);
  assert.equal(run.reviewer.started.length, 3, "a changed Decision summons the re-review");
  const answered = run.reviewer.briefs.at(-1)?.rereview;
  assert.ok(answered?.decisions?.length);

  run.reviewer.wrote(run.ref, await run.reviewer.verdictFileOf(run.ref));
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reviewer.briefs.at(-1)?.rereview, answered, "the prompt");
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 4);
  assert.deepEqual(run.reviewer.briefs.at(-1)?.rereview, answered, "the fresh start");
  assert.deepEqual(run.reviewer.reposted, []);
});

test("HEY-250: a run still at work records nothing and starts no retry, and the refusal is recorded once it has finished", async () => {
  const run = await rebased();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), phase: "running" }] });
  await run.refuse();
  await run.sweep();

  assert.equal(run.events().length, 0);
  assert.equal(run.host.comments.posted.length, 0);
  assert.equal(run.memory().looks.get(run.key)?.refusedOver, undefined);
  assert.equal(run.reviewer.started.length, 2);
  assert.deepEqual(run.reviewer.reposted, []);

  run.endRound();
  await run.pool.reviewNewHeads();
  assert.equal(run.events().length, 1);
  assert.equal(run.entry().standoff?.stage, "open");
});

test("HEY-250: after a restart nothing is recorded or started again, and a record stopped before the mark is only marked", async () => {
  const run = await rebased();
  await run.refuse();
  const pool = run.restartWith((kept) => {
    const look = present(kept.looks.get(run.key), "the remembered look for the run");
    delete look.refusedOver;
  });
  await run.sweep(3, pool);

  assert.equal(run.events().length, 1);
  assert.equal(run.host.comments.posted.length, 1);
  assert.equal(run.reviewer.started.length, 2);
  assert.equal(run.memory().looks.get(run.key)?.refusedOver, "h1");
});

test("HEY-250: a pull request no run holds gets one comment, across a restart too, and no retry", async () => {
  const run = await rebased({ held: false, rounds: 0 });
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [] });
  await run.refuse();
  await run.sweep(3, run.restartWith());

  assert.equal(run.host.comments.posted.length, 1);
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-250: with both routes ended and the block standing past the limit, the run gets the stale-block note", async () => {
  const run = await rebased();
  run.pull.feedback = { verdictAtHead: "none", reviewDecision: "changes-requested" };
  await run.refuse();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), standoff: { ...present(run.entry().standoff, "the standoff record of the run"), stage: "done" } }] });
  await run.pool.watchFeedback();
  assert.equal(run.entry().pullHeads?.[run.url]?.review, "changes-requested");
  clock.ms += (STALE_BLOCK_MINUTES + 1) * MINUTE;
  await run.pool.watchFeedback();
  await settled();

  assert.ok(isStaleBlockNote(run.entry().handedBack), run.entry().handedBack);
});

test("HEY-250: a dismissed block, a refused `convinced` and a refused `needs a decision` are not recorded as a stand-off", async () => {
  for (const [word, state] of [["not convinced", "DISMISSED"], ["convinced", "CHANGES_REQUESTED"], ["needs a decision", "CHANGES_REQUESTED"]] as const) {
    await assertNotRecorded(word, state);
  }
});
