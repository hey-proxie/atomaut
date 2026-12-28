/**
 * The shared fixtures of the pool-base-merge tests: the fake host and the clone a conflict is listed in, which is the git stand-in's data, the queue of a ticket queued or handed to a person,
 * and the worlds the watch runs over. Every test of this folder reads them from here.
 */
import assert from "node:assert/strict";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import type { Repository } from "../pool/fixtures/git-stand-in.test.support.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { KEY, NOW } from "../pool-base-merge/pool-base-merge-unheld-fixture.ts";
import { finishedWith, nextStepQueued } from "../pull-reading/kept-pulls-fixture.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find, replace } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { AsyncRun, IsDone, Restore, WorldOptions } from "./pool-base-merge-fixture.types.ts";

export const REPOSITORY = "a11ign/agent-org";

export const URL = fakePullUrl(REPOSITORY, 7);

export const CONFLICT_1 = "Conflict 1 on #7:";

export const MERGE_WITH = "Merge it with: git fetch origin main && git merge origin/main, resolve the files above, run the tests and push.";

/**
 * The ticket queued for its next plan step, step 1's pull request #7 open and in no entry: what happened to a11ign/agent-org#1921. Paused, so no run starts.
 *
 * @param more the fields of the entry that differ from the queued one
 */
export const nextStepQueue = (more: Partial<Entry> = {}): Queue => nextStepQueued(KEY, URL, { now: NOW, more });

/** The ticket finished on its own pull request #7. */
export const finishedOnPull = (): Queue => finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, { at: NOW - 10 });

/** What the board said to the log while `run` ran. */
export async function logged(run: AsyncRun): Promise<string> {
  const said: string[] = [];
  await runRedirected(run, said);
  return said.join("");
}

async function runRedirected(run: AsyncRun, said: string[]): Promise<void> {
  const restore = redirectStderr(said);
  try {
    await run();
  } finally {
    restore();
  }
}

function redirectStderr(said: string[]): Restore {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => {
    said.push(line);
    return true;
  }) as typeof process.stderr.write;
  return () => {
    process.stderr.write = write;
  };
}

/** A11-293: a run handed to a person is watched for its base as every finished run is. */
export const HANDED = "The pull requests keep getting feedback: the board answered 3 rounds on its own and stopped. Respond to review starts another. The latest: New review feedback on the pull request.";

/**
 * The ticket finished on a `reviewed` outcome for pull request #7, which the A11-213 stall flag then handed to a person (`handedBack`): the case of a11ign/agent-org#1933.
 *
 * @param more the fields of the entry that differ from the handed one
 */
export const reviewedHandedToAPerson = (more: Partial<Entry> = {}): Queue =>
  replace(finishedWith(KEY, { kind: "reviewed", prs: [{ repo: "agent-org", url: URL }] }, { at: NOW - 10 }), KEY, (entry) => ({ ...entry, handedBack: HANDED, ...more }));

/** The world of a run handed to a person whose pull request has a real conflict, watched until the board has decided it (`held`, once the files are listed). */
export async function heldConflict() {
  const held = world({ queue: reviewedHandedToAPerson() });
  held.host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await held.pool.watchFeedback();
  await until(() => held.events().includes("held"), "the conflict is decided once its files are listed");
  return held;
}

/**
 * The wait for something the board does after an await (the files of a conflict being listed), bounded.
 *
 * @param isDone the condition waited for
 * @param what what is said when it does not come
 */
export async function until(isDone: IsDone, what: string): Promise<void> {
  for (let tries = 0; tries < 500 && !isDone(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(isDone(), what);
}

/**
 * The pool over a world with pull request #7 (`pull` is what the host says of it), the queue `queue`, and the conflicting clone when `listable`; sweeps wait for the kept pull requests' sweep.
 * `listing` is the git the pool runs (the stand-in over the conflicting clone by default), and `listingMs` how long a listing takes, when either is given.
 */
export function world({ queue = nextStepQueue(), pull = { conflicting: true }, listable = true, git: listing, listingMs }: WorldOptions = {}) {
  const clone = temporaryDirectory("base-merge-");
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: pull });
  const clock = { at: NOW };
  const fixture = poolFixture({ keys: [KEY], now: () => clock.at, ...(listable && { clones: { "agent-org": clone } }) });
  fixture.store.set(typeof queue === "function" ? queue(HEAD, MAIN) : queue);
  const pool = fixture.restart({ codeHost: host, git: listing ?? gitStandIn(() => CONFLICTING), ...(listingMs !== undefined && { listingMs }) });
  return { host, fixture, pool, ...watchesOf(host, fixture, pool), clock, head: HEAD, base: MAIN };
}

/**
 * The sweep, and the reads a test makes of the watched ticket. The sweep wakes a pass (`tick`), which lists herdr without holding the loop (A11-282) and so ends
 * a few turns after the sweep: it is waited for, or its writes land between two reads of the store.
 *
 * @param host the fake code host the pool watches
 * @param fixture the pool's fixture, whose store the reads are made of
 * @param pool the pool the sweep watches
 */
function watchesOf(host: ReturnType<typeof createFakeCodeHost>, fixture: ReturnType<typeof poolFixture>, pool: ReturnType<ReturnType<typeof poolFixture>["restart"]>) {
  const sweep = async () => {
    await pool.watchFeedback();
    await pool.keptWatchDone();
    await pool.startReadsSettled();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const entry = (): Entry => present(find(fixture.store.get(), KEY), "the queue entry of the fixture ticket");
  const events = () => logOf(fixture.store.get(), KEY).filter((event) => event.kind === "base-merge").map((event) => (event.kind === "base-merge" ? event.step : ""));
  const asked = () => host.branchUpdates.asked.length;
  return { sweep, entry, events, asked };
}

const HEAD = "a".repeat(40);
const MAIN = "b".repeat(40);
/** A clone whose `main` moved after pull request #7 branched from it and changed the same line of `a.txt`: merging `main` into the pull request's head conflicts there. */
const CONFLICTING: Repository = { head: MAIN, branch: "main", refs: { "origin/main": MAIN, "origin/HEAD": MAIN, [HEAD]: HEAD }, conflicts: ["a.txt"] };

/** The world of a run handed to a person, watched once. */
export async function handedAndWatched() {
  const watched = world({ queue: reviewedHandedToAPerson() });
  await watched.pool.watchFeedback();
  return watched;
}
