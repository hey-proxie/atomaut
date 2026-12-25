// @ts-check
/** module: the board the HEY-363 tests share: the finished run NBF-1 whose pull request the reviewer blocks, watched once so that its feedback round is queued and waits for a slot */
import assert from "node:assert/strict";
import type { FakePull } from "../../../plugins/fakes/code-host.ts";
import { board, HEAD } from "../../pull-routes/pull-review-route-fixture.ts";
import { logEvent, logOf } from "../../queue/run-log.ts";
import { settled } from "./pool-standoff-fixture.ts";
import { wokenPassFinished } from "../../pool-settle/pool-settled-fixture.ts";
import { REVIEWER_LOGIN } from "../../reviewer-port/reviewer-port.ts";
import type { PoolDeps as PoolDependencies } from "../pool-seams.types.ts";

export const KEY = "NBF-1";
export const EDITED = "Closes NBF-1\n\n## After merge: how and by whom\n\nThe next step reads the log.\n";

/** A board whose reviewer looked at the head, ended and requested changes, with the run's feedback round queued on a board with no free slot. `deps` replaces parts of the pool's, and `over` is laid on the pull request before the watch. */
// eslint-disable-next-line unicorn/prefer-options-parameter -- the tests call it as queuedBoard(deps, over) in position, and an options object would change a test file outside this chunk
export async function queuedBoard(dependencies: Partial<PoolDependencies> = {}, over: Partial<FakePull> = {}) {
  const run = await blockedAt50(dependencies);
  Object.assign(run.pull, over);
  holdSlots(run);
  await watch(run);
  const entry = () => run.fixture.store.get().entries[0];
  assert.equal(entry().phase, "queued", "the block queued a round");
  return { ...run, entry, events: () => logOf(run.fixture.store.get(), KEY) };
}

/** A board whose reviewer ended after looking at the head, and requested changes; `dependencies` replaces parts of the pool's. */
export async function blockedAt50(dependencies: Partial<PoolDependencies>) {
  const run = await board(dependencies);
  await run.ask();
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  rules(run, "CHANGES_REQUESTED", 50);
  return run;
}

/** The reviewer of `run` posts `state` at the head, at `at`. */
export function rules(run: Awaited<ReturnType<typeof board>>, state: "CHANGES_REQUESTED" | "APPROVED", at: number): void {
  Object.assign(run.pull, { reviews: [...run.pull.reviews, { author: REVIEWER_LOGIN, state, commit: HEAD, at, body: "Reasons." }] });
}

/** Records the run of `run` as ended, and leaves it no slot, so a queued round waits. */
export function holdSlots(run: Awaited<ReturnType<typeof board>>): void {
  const queue = logEvent(run.fixture.store.get(), KEY, { at: 15, body: { kind: "finished", outcome: "ready-pr" } });
  run.fixture.store.set({ ...queue, max: 0 });
}

/** One watch of the board of `run`, and the pass that keeps the holds. */
export async function watch(run: Awaited<ReturnType<typeof board>>): Promise<void> {
  await run.pool.watchFeedback();
  await settled();
  await run.pool.tick();
  await wokenPassFinished();
}
