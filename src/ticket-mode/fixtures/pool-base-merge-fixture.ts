/**
 * The shared fixtures of the pool-base-merge tests: the fake host and the real repository a conflict is built in, the queue of a ticket queued or handed to a person,
 * and the worlds the watch runs over. Every test of this folder reads them from here.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { copiedRepository } from "../../lib/copied-repository-fixture.ts";
import { createFakeCodeHost, fakePullUrl, type FakePull } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { finishedWith, nextStepQueued } from "../pull-reading/kept-pulls-fixture.ts";
import { defaultGit, type Git } from "../worktree-ready/worktree.ts";
import { find, replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { KEY, NOW } from "../pool-base-merge/pool-base-merge-unheld-fixture.ts";

export const REPOSITORY = "a11ign/agent-org";

export const URL = fakePullUrl(REPOSITORY, 7);

export const CONFLICT_1 = "Conflict 1 on #7:";

export const MERGE_WITH = "Merge it with: git fetch origin main && git merge origin/main, resolve the files above, run the tests and push.";

/**
 * Real git with every `GIT_*` scrubbed, synchronous for the test's own setup.
 *
 * @param cwd the directory git runs in
 * @param args the git arguments
 */
export const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"];

const commit = ({ cwd, file, text, message }: { cwd: string; file: string; text: string; message: string }) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, ["add", file]);
  git(cwd, [...IDENTITY, "commit", "-q", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
};

/**
 * The ticket queued for its next plan step, step 1's pull request #7 open and in no entry: what happened to a11ign/agent-org#1921. Paused, so no run starts.
 *
 * @param more the fields of the entry that differ from the queued one
 */
export const nextStepQueue = (more: Partial<Entry> = {}): Queue => nextStepQueued(KEY, URL, { now: NOW, more });

/** The ticket finished on its own pull request #7. */
export const finishedOnPull = (): Queue => finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, { at: NOW - 10 });

/** What the board said to the log while `run` ran. */
export async function logged(run: () => Promise<void>): Promise<string> {
  const said: string[] = [];
  await runRedirected(run, said);
  return said.join("");
}

async function runRedirected(run: () => Promise<void>, said: string[]): Promise<void> {
  const restore = redirectStderr(said);
  try {
    await run();
  } finally {
    restore();
  }
}

function redirectStderr(said: string[]): () => void {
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
 * @param check the condition waited for
 * @param what what is said when it does not come
 */
export async function until(check: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 500 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), what);
}

/**
 * The pool over a world with pull request #7 (`pull` is what the host says of it), the queue `queue`, and the real repository when `listable`; sweeps wait for the kept pull requests' sweep.
 * `listing` is the git the pool lists herdr's panes with (the real git by default, since the repository is real), and `listingMs` how long a listing takes, when either is given.
 */
export function world({ queue = nextStepQueue(), pull = { conflicting: true }, listable = true, git: listing, listingMs }: { queue?: Queue | ((head: string, base: string) => Queue); pull?: FakePull["feedback"]; listable?: boolean; git?: Git; listingMs?: number } = {}) {
  const repository = conflictingRepository();
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 7, { head: repository.head, feedback: pull });
  const clock = { at: NOW };
  const fixture = poolFixture({ keys: [KEY], now: () => clock.at, ...(listable ? { clones: { "agent-org": repository.clone } } : {}) });
  fixture.store.set(typeof queue === "function" ? queue(repository.head, repository.base) : queue);
  const pool = fixture.restart({ codeHost: host, git: listing ?? defaultGit, ...(listingMs === undefined ? {} : { listingMs }) });
  return { host, fixture, pool, ...watchesOf(host, fixture, pool), clock, head: repository.head, base: repository.base };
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
  const entry = (): Entry => find(fixture.store.get(), KEY)!;
  const events = () => logOf(fixture.store.get(), KEY).filter((event) => event.kind === "base-merge").map((event) => (event.kind === "base-merge" ? event.step : ""));
  const asked = () => host.branchUpdates.asked.length;
  return { sweep, entry, events, asked };
}

/**
 * A bare origin whose `main` moved to `a.txt: theirs` after a pull request (#7, at `refs/pull/7/head`, as the host keeps it) branched from it and changed the same line to `ours`, and a clone of it: merging `main` into the pull request conflicts in `a.txt`.
 * Returns the clone, the pull request's head and the commit `main` is at in the clone. Built once per file, and a copy for each call.
 */
export const conflictingRepository: () => Readonly<{ clone: string; head: string; base: string }> = copiedRepository("base-merge-", conflictingRepositoryIn);

function conflictingRepositoryIn(root: string) {
  const origin = join(root, "origin.git");
  const seed = join(root, "seed");
  const head = seedBranches(root, origin, seed);
  commit({ cwd: seed, file: "a.txt", text: "theirs\n", message: "main moved" });
  git(seed, ["push", "-q", "origin", "main"]);
  const clone = join(root, "clone");
  git(root, ["clone", "-q", origin, clone]);
  return { clone, head, base: git(clone, ["rev-parse", "origin/main"]) };
}

/**
 * The origin with `main` at its base commit and pull request #7 pushed to `refs/pull/7/head`, and the seed checked out on `main` again; returns the pull request's head.
 *
 * @param root the directory the repositories are made in
 * @param origin the bare origin's path
 * @param seed the seed clone's path
 */
function seedBranches(root: string, origin: string, seed: string): string {
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["init", "-q", "-b", "main", seed]);
  commit({ cwd: seed, file: "a.txt", text: "base\n", message: "base" });
  git(seed, ["remote", "add", "origin", origin]);
  git(seed, ["push", "-q", "origin", "main"]);
  git(seed, ["checkout", "-q", "-b", "feature"]);
  const head = commit({ cwd: seed, file: "a.txt", text: "ours\n", message: "the pull request's change" });
  git(seed, ["push", "-q", "origin", `${head}:refs/pull/7/head`]);
  git(seed, ["checkout", "-q", "main"]);
  return head;
}

/** The world of a run handed to a person, watched once. */
export async function handedAndWatched() {
  const watched = world({ queue: reviewedHandedToAPerson() });
  await watched.pool.watchFeedback();
  return watched;
}
