// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the tracker, herdr and the clock are fakes, and the reviewer memory is a file in a throwaway state directory; nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolDeps } from "../pool/pool-seams.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { readReviewerMemory, noReviewerMemory, reviewerMemoryPath, writeReviewerMemory, type Look } from "../reviewer-port/reviewer-port.ts";
import { adoptRememberedReviewers } from "../pool-reviewers/pool-reviewers.ts";
import { applyMoves } from "./apply.ts";

const OLD = "https://github.com/a11ign/agent-org/pull/7";
const NEW = "https://github.com/hey-proxie/atomaut/pull/7";
const MOVES = { "a11ign/agent-org": "hey-proxie/atomaut" };
const HEAD = "abc";
const LOOK: Look = { at: 5, body: "the pull request's body", decisions: "the ticket's decisions", plan: "the plan's decisions" };

/**
 * A pool over a fixture whose reviewer memory file, written before the pool starts, holds a reviewer started and looked at {@link OLD}, and whose queue records a finished run holding {@link OLD}, with `moves` as what the board has learned.
 *
 * @param moves what the queue records of repository moves
 */
function transferred(moves?: Readonly<Record<string, string>>) {
  const made = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false } });
  const memoryFile = reviewerMemoryPath(made.settings.stateDir);
  const memory = noReviewerMemory();
  memory.started.add(`${OLD}@${HEAD}`);
  memory.looks.set(`${OLD}@${HEAD}`, LOOK);
  writeReviewerMemory(memoryFile, memory);
  const queue = made.store.get();
  const entry = { ...queue.entries[0], phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: OLD }] } } as unknown as Entry;
  made.store.set({ ...queue, entries: [entry], ...(moves === undefined ? {} : { repoMoves: moves }) } as Queue);
  const start = (): PoolContext => newPoolContext(made.store, { settings: made.settings, source: {} as never, hook: { node: "/node", bin: "/bin.ts" }, herdr: () => "", now: () => 1_000, codeHost: createFakeCodeHost() } as unknown as PoolDeps);
  return { ...made, memoryFile, start };
}

test("HEY-152: a restart reads the reviewer memory under the repository's new name, so a head reviewed under the old one keeps its look and no second reviewer starts for it", () => {
  const ctx = transferred(MOVES).start();
  assert.deepEqual([...ctx.reviewerStarted], [`${NEW}@${HEAD}`]);
  assert.deepEqual(ctx.reviewerMemory.looks.get(`${NEW}@${HEAD}`), LOOK, "its look, with the plan and decisions it was briefed with");
  assert.equal(ctx.reviewerMemory.looks.has(`${OLD}@${HEAD}`), false);
  assert.deepEqual([...transferred().start().reviewerStarted], [`${OLD}@${HEAD}`], "the cause: with no move the head is known under the old name only, and the new one would start a reviewer");
});

test("HEY-152: applyMoves rewrites the queue, the memory file and the pool's own copies together, so the file is not read back with the old name", () => {
  const run = transferred();
  const ctx = run.start();
  run.store.set({ ...run.store.get(), repoMoves: MOVES });
  ctx.reviewerDropped.add(`${OLD}@${HEAD}`);
  ctx.refusedHeads.add(`${OLD}@${HEAD}`);
  ctx.refusedHeads.add("no-commentOnPull");
  ctx.settledPulls.add(OLD);
  ctx.reviewerDialogRestarts.add(`${OLD}@${HEAD}`);
  ctx.repliesRead.add(`${OLD}@${HEAD}`);
  ctx.fit.said.add(`${OLD}@${HEAD}`);
  ctx.greenSeen.set(`${OLD}@${HEAD}`, 9);
  ctx.closing.set(`${OLD}@${HEAD}`, { pr: OLD, head: HEAD });
  ctx.stackMergeAsked.set(OLD, { head: HEAD, at: 3 });
  ctx.baseMerges.set(OLD, { head: HEAD, step: "listing" });
  ctx.baseMerges.set(`unheld ${OLD}`, { head: HEAD, step: "behind", at: 4 });
  applyMoves(ctx);
  const [held] = run.store.get().entries;
  assert.deepEqual(held.outcome && "prs" in held.outcome ? held.outcome.prs : [], [{ repo: "a11ign/agent-org", url: NEW }]);
  assert.deepEqual([...ctx.reviewerStarted], [`${NEW}@${HEAD}`]);
  assert.deepEqual([...ctx.reviewerDropped], [`${NEW}@${HEAD}`]);
  assert.deepEqual([...ctx.refusedHeads].sort(), [`${NEW}@${HEAD}`, "no-commentOnPull"], "a key that is no address stays");
  assert.deepEqual([...ctx.settledPulls], [NEW]);
  assert.deepEqual([...ctx.reviewerDialogRestarts], [`${NEW}@${HEAD}`], "the one fresh reviewer a stuck head gets is not given twice");
  assert.deepEqual([...ctx.repliesRead], [`${NEW}@${HEAD}`], "a round's replies are read once");
  assert.deepEqual([...ctx.fit.said], [`${NEW}@${HEAD}`]);
  assert.deepEqual([...ctx.greenSeen], [[`${NEW}@${HEAD}`, 9]]);
  assert.deepEqual([...ctx.stackMergeAsked.keys()], [NEW], "what the board did about a pull request's stack merge");
  assert.deepEqual([...ctx.baseMerges.keys()].sort(), [NEW, `unheld ${NEW}`], "and about its base");
  assert.deepEqual([...ctx.closing], [[`${NEW}@${HEAD}`, { pr: NEW, head: HEAD }]], "a reviewer being closed, under its new key and for the new address");
  const { memory } = readReviewerMemory(run.memoryFile);
  assert.deepEqual([...memory.started], [`${NEW}@${HEAD}`], "the file on disk");
  assert.deepEqual([...memory.looks], [[`${NEW}@${HEAD}`, LOOK]]);
});

test("HEY-152: a start the file holds under the old name and the pool does not (`ticket:review` wrote it) is moved too, and is not read back as an unknown reviewer", () => {
  const run = transferred(MOVES);
  const ctx = run.start();
  const { memory } = readReviewerMemory(run.memoryFile);
  memory.started.add(`${OLD}@def`);
  memory.looks.set(`${OLD}@def`, LOOK);
  writeReviewerMemory(run.memoryFile, memory);
  ctx.reviewerStarted.add(`${OLD}@ghi`);
  applyMoves(ctx);
  assert.deepEqual([...ctx.reviewerStarted].sort(), [`${NEW}@abc`, `${NEW}@def`, `${NEW}@ghi`], "the file's start is taken in under the new name, and no old key comes back");
  assert.deepEqual([...readReviewerMemory(run.memoryFile).memory.started].sort(), [`${NEW}@abc`, `${NEW}@def`, `${NEW}@ghi`]);
});

test("HEY-152: a restart rewrites the memory file too, so the old keys are not read back into the pool before the first transfer check", () => {
  const run = transferred(MOVES);
  const ctx = run.start();
  assert.deepEqual([...readReviewerMemory(run.memoryFile).memory.started], [`${NEW}@${HEAD}`], "the file on disk");
  ctx.reviewerDropped.add(`${NEW}@${HEAD}`);
  adoptRememberedReviewers(ctx);
  assert.deepEqual([...ctx.reviewerStarted], [`${NEW}@${HEAD}`], "a head dropped under the new key is not brought back under the old one");
});

test("HEY-152: applyMoves with nothing to move writes neither the queue nor the memory file", () => {
  const run = transferred(MOVES);
  const ctx = run.start();
  applyMoves(ctx);
  let writes = 0;
  const watched = newPoolContext({ get: run.store.get, set: (queue: Queue) => { writes += 1; run.store.set(queue); } }, { settings: run.settings, source: {} as never, hook: { node: "/node", bin: "/bin.ts" }, herdr: () => "", now: () => 1_000, codeHost: createFakeCodeHost() } as unknown as PoolDeps);
  const before = JSON.stringify(readReviewerMemory(run.memoryFile).memory.started);
  applyMoves(watched);
  assert.equal(writes, 0, "the second pass finds the queue as it should be");
  assert.equal(JSON.stringify(readReviewerMemory(run.memoryFile).memory.started), before);
  assert.doesNotThrow(() => applyMoves(transferred().start()), "and a queue with no moves is left alone");
});
