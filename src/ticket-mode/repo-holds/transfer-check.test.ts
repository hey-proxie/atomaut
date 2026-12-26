// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the tracker, herdr and the clock are fakes, and the clones' origins are read through a stub or from a throwaway repository; nothing reaches GitHub
/**
 * HEY-109: after a11ign/agent-org moved to hey-proxie/atomaut the a11ign board kept starting its tickets, each of which failed its push. The board now asks the code host what a clone's origin is called today, and holds a clone whose origin names another repository, saying where it went.
 */
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldRuns } from "../pool-start/pool-figures.ts";
import { checkTransfers, clonesDueForTransferCheck, repositoriesDueForMoveCheck, TRANSFER_CHECK_EVERY_MS } from "./transfer-check.ts";
import { realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { stillMovedWords, repositoryHoldRoute } from "./release-route.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { releaseRepository } from "./holds.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { WhileLogged, StderrCapture } from "./push-hold.types.ts";
import type { NamedHost, RunWithStore } from "./transfer-check.types.ts";
import assert from "node:assert/strict";

const CLONE = "agent-org";
const OLD = "a11ign/agent-org";
const NEW = "hey-proxie/atomaut";
const HELD_SENTENCE = `${CLONE} is held: its origin ${OLD} now redirects to ${NEW}; move its tickets to the board that owns ${NEW}, or point the clone's origin at it`;

/**
 * A pool context over a fixture whose host file clones `CLONE`.
 *
 * @param host the code host the pool asks
 */
function context(host = createFakeCodeHost()) {
  const at = { now: 1_000 };
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: `/repos/${CLONE}` }, now: () => at.now });
  const poolContext: PoolContext = newPoolContext(made.store, { settings: made.settings, source: {} as never, hook: { node: "/node", bin: "/bin.ts" }, herdr: () => "", now: () => at.now, codeHost: host } as unknown as PoolDependencies);
  return { ...made, ctx: poolContext, host, at };
}

/**
 * The lines the board writes to stderr while `act` runs.
 *
 * @param act what is run
 */
async function loggedBy(act: WhileLogged): Promise<string[]> {
  await using captured = capturingStderr();
  await act();
  return captured.lines;
}

/**
 * Send what is written to stderr into the returned lines, until the returned disposable is disposed.
 */
function capturingStderr(): StderrCapture {
  const lines: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return { lines, [Symbol.asyncDispose]: async () => { process.stderr.write = write; } };
}

/** A reader of origins that answers `url` for the clone, as `warmOrigins` answers it. */
const originOf = (url: string | undefined): OriginReader => () => url;

test("HEY-109: an origin whose current name differs from it is reported, and its repository held, with where it went", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const run = context(host);
  const lines = await loggedBy(() => checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`)));
  assert.ok(lines.some((line) => line.includes(`${CLONE}: its origin ${OLD} now redirects to ${NEW}; held`)), `the board logs where it went: ${lines.join("")}`);
  assert.deepEqual(run.store.get().repoHolds, { [CLONE]: { kind: "transfer", reason: `${OLD} now redirects to ${NEW}`, since: 1_000, configured: OLD, movedTo: NEW } });
  assert.deepEqual(host.calls.filter((call) => call.startsWith("currentRepositoryName")), [`currentRepositoryName ${OLD}`]);
  const queued = run.store.get().entries.map((entry) => ({ ...entry, plannedRepo: CLONE, blockers: [], blockersReadAt: 1_000, paths: [] }));
  assert.deepEqual(heldRuns({ ...run.store.get(), entries: queued }, 1_000), [{ key: "NBF-1", reason: HELD_SENTENCE }], "a queued run of the clone says where it went");
});

test("HEY-109: an equal name in another case holds nothing, and a host that does not answer changes nothing", async () => {
  const same = createFakeCodeHost();
  same.seedRepositoryName(OLD, "A11IGN/Agent-Org");
  const run = context(same);
  await checkTransfers(run.ctx, originOf(`git@github.com:${OLD}.git`));
  assert.equal(run.store.get().repoHolds, undefined);
  const silent = context(createFakeCodeHost());
  await checkTransfers(silent.ctx, originOf(`https://github.com/${OLD}`));
  assert.equal(silent.store.get().repoHolds, undefined, "null is 'could not ask', never 'it has not moved'");
});

test("HEY-109: an origin repointed at the new name releases the hold, and a push hold is left alone", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  host.seedRepositoryName(NEW, NEW);
  const run = context(host);
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`));
  assert.equal(run.store.get().repoHolds?.[CLONE]?.kind, "transfer");
  run.at.now += TRANSFER_CHECK_EVERY_MS;
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  assert.equal(run.store.get().repoHolds, undefined, "the origin names the repository's name again");
  run.store.set({ ...run.store.get(), repoHolds: { [CLONE]: { kind: "push", reason: "denied", since: 5 } } });
  run.at.now += TRANSFER_CHECK_EVERY_MS;
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  assert.equal(run.store.get().repoHolds?.[CLONE]?.kind, "push", "a hold a refused push set is a passing push check's to clear");
});

test("HEY-109: each clone is asked about at most once an hour, and a code host with no such read is never asked", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, OLD);
  const run = context(host);
  const asked = () => host.calls.filter((call) => call.startsWith("currentRepositoryName")).length;
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}`));
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}`));
  assert.equal(asked(), 1, "the second pass in the same hour asks nothing");
  assert.deepEqual(clonesDueForTransferCheck(run.ctx), []);
  run.at.now += TRANSFER_CHECK_EVERY_MS - 1;
  assert.deepEqual(clonesDueForTransferCheck(run.ctx), [], "one millisecond short of the hour");
  run.at.now += 1;
  assert.deepEqual(clonesDueForTransferCheck(run.ctx), [CLONE]);
  const old = context(withoutKeys(createFakeCodeHost(), "currentRepositoryName") as unknown as ReturnType<typeof createFakeCodeHost>);
  assert.deepEqual(clonesDueForTransferCheck(old.ctx), []);
});

test("HEY-109: a clone whose origin cannot be read, or is not a GitHub address, is not asked about", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const run = context(host);
  await checkTransfers(run.ctx, originOf(undefined));
  assert.equal(run.store.get().repoHolds, undefined);
  assert.equal(host.calls.some((call) => call.startsWith("currentRepositoryName")), false);
});

test("HEY-109: the board's background start reads make the check: a clone whose real origin names a moved repository is held on the next pass", async () => {
  const directory = temporaryDirectory("transfer-clone-");
  const clone = join(directory, CLONE);
  execFileSync("git", ["init", "--quiet", clone], { env: sandboxGitEnvironment() });
  execFileSync("git", ["-C", clone, "remote", "add", "origin", `https://github.com/${OLD}.git`], { env: sandboxGitEnvironment() });
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: clone } });
  const pool = made.restart({ codeHost: host, originRun: realOriginRun });
  await pool.tick();
  assert.equal(made.store.get().repoHolds?.[CLONE]?.movedTo, NEW);
  const queue = made.store.get();
  assert.equal(queue.repoHolds?.[CLONE]?.configured, OLD);
});

test("HEY-109: the release route refuses a transfer hold while the origin still names the moved repository, and releases it once the origin is repointed", async () => {
  let queue = { entries: [], max: 3, paused: false, repoHolds: { [CLONE]: { kind: "transfer" as const, reason: "moved", since: 1, configured: OLD, movedTo: NEW } } } as import("../queue/queue-entries-and-outcomes.ts").Queue;
  const store = { get: () => queue, set: (next: typeof queue) => { queue = next; } };
  const answer = (origin: string | undefined) => repositoryHoldRoute({ store, clones: { [CLONE]: "/x" }, origins: async () => originOf(origin), wake: () => {}, view: () => "view" }, "POST", `/api/repo-holds/${CLONE}/release`);
  assert.deepEqual(await answer(`https://github.com/${OLD}.git`), [409, { error: `${CLONE}'s origin still names ${OLD}, which GitHub moved to ${NEW}: point the clone's origin at it first` }]);
  assert.ok(queue.repoHolds?.[CLONE], "the hold stands");
  assert.deepEqual(await answer(`https://github.com/${NEW}.git`), [200, "view"]);
  assert.equal(queue.repoHolds, undefined);
  assert.equal(releaseRepository(queue, CLONE), queue, "releasing what is not held is no change");
});

test("HEY-109: a transfer hold whose clone's origin cannot be read may be released by hand, since nothing says it would come back", () => {
  const hold = { kind: "transfer" as const, reason: "moved", since: 1, configured: OLD, movedTo: NEW };
  assert.equal(stillMovedWords(CLONE, hold, undefined), null);
  assert.equal(stillMovedWords(CLONE, { ...hold, kind: "push" }, `https://github.com/${OLD}`), null, "a push hold is released as asked");
});

/** The pull request a run recorded under the old name, before the transfer. */
const OLD_PULL = `https://github.com/${OLD}/pull/7`;
const NEW_PULL = `https://github.com/${NEW}/pull/7`;

/** `run`'s only queued run, as one that finished and recorded {@link OLD_PULL} as its pull request. */
function recordedUnderOldName(run: RunWithStore): void {
  const queue = run.store.get();
  run.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: OLD, url: OLD_PULL }] } })) as typeof queue.entries });
}

test("HEY-152: a clone whose origin names a moved repository records the move as well as the hold, and the move stays once the origin is repointed and the hold released", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  host.seedRepositoryName(NEW, NEW);
  const run = context(host);
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`));
  assert.deepEqual(run.store.get().repoMoves, { [OLD]: NEW });
  assert.equal(run.store.get().repoHolds?.[CLONE]?.kind, "transfer", "the hold is recorded as before");
  run.at.now += TRANSFER_CHECK_EVERY_MS;
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  assert.equal(run.store.get().repoHolds, undefined, "the origin names the new repository, so the hold is released");
  assert.deepEqual(run.store.get().repoMoves, { [OLD]: NEW }, "and the move, which is about identity and not about starting runs, is kept");
});

test("HEY-152: an origin already at the new name still learns the move from a pull request the queue holds under the old one, and holds nothing", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  host.seedRepositoryName(NEW, NEW);
  const run = context(host);
  recordedUnderOldName(run);
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  assert.deepEqual(host.calls.filter((call) => call.startsWith("currentRepositoryName")), [`currentRepositoryName ${NEW}`, `currentRepositoryName ${OLD}`], "the clone's repository, then the one the pull request names");
  assert.deepEqual(run.store.get().repoMoves, { [OLD]: NEW });
  assert.equal(run.store.get().repoHolds, undefined, "no clone stands behind the old name, so nothing is held");
});

test("HEY-152: each repository a held pull request names is asked about at most once an hour, and one a clone's origin names is asked with the clone and not again", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, OLD);
  const run = context(host);
  recordedUnderOldName(run);
  const asked = () => host.calls.filter((call) => call === `currentRepositoryName ${OLD}`).length;
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  assert.equal(asked(), 1);
  assert.deepEqual(repositoriesDueForMoveCheck(run.ctx), []);
  run.at.now += TRANSFER_CHECK_EVERY_MS - 1;
  assert.deepEqual(repositoriesDueForMoveCheck(run.ctx), [], "one millisecond short of the hour");
  run.at.now += 1;
  assert.deepEqual(repositoriesDueForMoveCheck(run.ctx), [OLD]);
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`));
  assert.equal(asked(), 2, "a clone whose origin names the repository asks about it once: the clone's own question");
  assert.deepEqual(run.store.get().repoMoves, undefined, "a repository that kept its name records no move");
});

test("HEY-152: a host that cannot be asked, or does not answer, records no move", async () => {
  const silent = context(createFakeCodeHost());
  recordedUnderOldName(silent);
  await checkTransfers(silent.ctx, originOf(`https://github.com/${OLD}`));
  assert.equal(silent.store.get().repoMoves, undefined, "null is 'could not ask', never 'it has moved'");
  const old = context(withoutKeys(createFakeCodeHost(), "currentRepositoryName") as unknown as ReturnType<typeof createFakeCodeHost>);
  recordedUnderOldName(old);
  assert.deepEqual(repositoriesDueForMoveCheck(old.ctx), []);
});

test("HEY-152: a check that learns a move rewrites the old address the queue holds, and says so", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const run = context(host);
  recordedUnderOldName(run);
  const lines = await loggedBy(() => checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`)));
  const [held] = run.store.get().entries;
  assert.deepEqual(held.outcome && "prs" in held.outcome ? held.outcome.prs : [], [{ repo: OLD, url: NEW_PULL }]);
  assert.ok(lines.some((line) => line.includes(`${OLD} is called ${NEW} now`)), lines.join(""));
});

test("HEY-152: a clone whose origin names a repository that exists again under the old name forgets the move for it", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const run = context(host);
  recordedUnderOldName(run);
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`));
  assert.deepEqual(run.store.get().repoMoves, { [OLD]: NEW });
  host.seedRepositoryName(OLD, OLD);
  run.at.now += TRANSFER_CHECK_EVERY_MS;
  await checkTransfers(run.ctx, originOf(`https://github.com/${OLD}.git`));
  assert.equal(run.store.get().repoMoves, undefined, "a redirect would have answered the new name; the same name is a repository of its own");
});

test("HEY-152: a question about a repository a pull request names that the host rejects does not stop the pass from applying the moves it knows", async () => {
  const host = createFakeCodeHost();
  host.seedRepositoryName(NEW, NEW);
  const run = context(host);
  const other = "other-org/other";
  const queue = run.store.get();
  run.store.set({ ...queue, repoMoves: { [OLD]: NEW }, entries: queue.entries.map((entry) => ({ ...entry, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: OLD, url: OLD_PULL }, { repo: other, url: `https://github.com/${other}/pull/1` }] } })) as typeof queue.entries });
  const asking = host as unknown as NamedHost;
  const answer = asking.currentRepositoryName.bind(host);
  asking.currentRepositoryName = async (name) => { if (name === other) throw new Error("HTTP 502"); return answer(name); };
  await checkTransfers(run.ctx, originOf(`https://github.com/${NEW}.git`));
  const [held] = run.store.get().entries;
  assert.deepEqual(held.outcome && "prs" in held.outcome ? held.outcome.prs.map(({ url }) => url) : [], [NEW_PULL, `https://github.com/${other}/pull/1`]);
});
