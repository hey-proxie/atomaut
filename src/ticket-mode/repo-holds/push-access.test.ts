/**
 * HEY-392: the board asks whether it can push where a run works before it starts it, and holds what it cannot push to.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { createKnownPool } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import { heldRepositoryOf, holdRepository, holdWords } from "./holds.ts";
import { movedRepositoryNamed } from "./owning-board.ts";
import { isAwaitingPushAnswer, isRefusalFresh, PUSH_CHECK_EVERY_MS, PUSH_CHECK_RETRY_MS, repositoriesDueForPushCheck } from "./push-access.ts";
import type { PushQuestionAnswer } from "./push-access.types.ts";
import { recordPushCheck } from "./push-hold.ts";
import { repositoryHoldRoute } from "./release-route.ts";
import { checkTransfers } from "./transfer-check.ts";

const CLONE = "agent-org";
const OLD = "a11ign/agent-org";
const NEW = "hey-proxie/atomaut";
const ORIGIN: OriginReader = () => `https://github.com/${OLD}.git`;

test("HEY-392: a repository the board can push to is not held, and is asked about once an hour", async () => {
  const run = context(true);
  await run.check();
  assert.equal(run.holds(), undefined);
  run.at.now += PUSH_CHECK_EVERY_MS - 1;
  await run.check();
  assert.equal(run.asked().length, 1);
  run.at.now += 1;
  await run.check();
  assert.equal(run.asked().length, 2);
});

test("HEY-392: a run waits for the first answer about its repository, and then starts", async () => {
  const run = context(true);
  const entry = run.queueRun({});
  assert.equal(isAwaitingPushAnswer(run.ctx, entry), true);
  await run.check();
  assert.equal(isAwaitingPushAnswer(run.ctx, entry), false);
  assert.equal(heldRepositoryOf(entry, run.store.get()), undefined);
});

test("HEY-392: a planning run and a talk session wait for no answer", () => {
  const run = context(true);
  assert.equal(isAwaitingPushAnswer(run.ctx, run.queueRun({ talk: true })), false);
  assert.equal(isAwaitingPushAnswer(run.ctx, run.queueRun({ plan: {} as Entry["plan"] })), false);
});

test("HEY-392: a repository it cannot push to is held, and a run of it does not start", async () => {
  const run = context(false);
  const entry = run.queueRun({});
  await run.check();
  assert.deepEqual(run.holds(), { [CLONE]: { kind: "access", reason: `no push access to ${OLD}`, since: 1000, configured: OLD } });
  const repositoryHolds = present(run.holds(), "the holds on the repositories of the run");
  assert.equal(holdWords(CLONE, repositoryHolds[CLONE]), `${CLONE} is held: this board has no push access to ${OLD}`);
  assert.equal(heldRepositoryOf(entry, run.store.get())?.repo, CLONE);
  assert.equal(isRefusalFresh(run.ctx, CLONE), true);
  run.at.now += PUSH_CHECK_EVERY_MS;
  assert.equal(isRefusalFresh(run.ctx, CLONE), false);
});

test("HEY-392: a redirect is asked about under the new name, and the hold says both", async () => {
  const run = context(false, NEW);
  await run.check();
  assert.deepEqual(run.asked(), [`canPushTo ${NEW}`]);
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].movedTo, NEW);
  const repositoryHolds = present(run.holds(), "the holds on the repositories of the run");
  assert.equal(holdWords(CLONE, repositoryHolds[CLONE]), `${CLONE} is held: this board has no push access to ${NEW} (its origin ${OLD} now redirects there)`);
  assert.equal(movedRepositoryNamed(run.store.get(), CLONE)?.movedTo, NEW, "findings still go to the board that owns it");
});

test("HEY-392: a plan that names an owner/name with no clone here is asked about and held", async () => {
  const run = context(true);
  run.host.seedRepositoryName("hey-proxie/other", "hey-proxie/other");
  run.host.seedPushAccess("hey-proxie/other", false);
  await run.check();
  const entry = run.queueRun({ plannedRepo: undefined, paths: ["hey-proxie/other:src/a.ts"] });
  assert.deepEqual(repositoriesDueForPushCheck(run.ctx), ["hey-proxie/other"]);
  assert.equal(isAwaitingPushAnswer(run.ctx, entry), true);
  await run.check();
  assert.equal(heldRepositoryOf(entry, run.store.get())?.repo, "hey-proxie/other");
});

test("HEY-392: a failed read holds nothing, releases nothing, lets the run start and is asked again after ten minutes", async () => {
  const run = context(null);
  const entry = run.queueRun({});
  await run.check();
  assert.equal(run.holds(), undefined);
  assert.equal(isAwaitingPushAnswer(run.ctx, entry), false);
  run.at.now += PUSH_CHECK_RETRY_MS;
  const held: RepositoryHold = { kind: "access", reason: "r", since: 1, configured: OLD };
  run.store.set(holdRepository(run.store.get(), CLONE, held));
  await run.check();
  assert.equal(run.asked().length, 2);
  assert.deepEqual(run.holds(), { [CLONE]: held });
});

test("HEY-392: access that returns releases the hold, and a redirect that still stands is held as a transfer at once", async () => {
  const run = context(false, NEW);
  await run.check();
  run.host.seedPushAccess(NEW, true);
  run.at.now += PUSH_CHECK_EVERY_MS;
  await run.check();
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].kind, "transfer");
});

test("HEY-392: no push access replaces a push and a transfer hold, and neither replaces it", () => {
  const access: RepositoryHold = { kind: "access", reason: "r", since: 2 };
  const kinds = (["push", "transfer"] as const).map((kind) => {
    const under = holdRepository({ repoHolds: { r: { kind, reason: "u", since: 1 } } } as never, "r", access);
    return [under.repoHolds?.r.kind, holdRepository(under, "r", { kind, reason: "u", since: 3 }).repoHolds?.r.kind];
  });
  assert.deepEqual(kinds, [["access", "access"], ["access", "access"]]);
});

test("HEY-392: a redirected owner/name with no clone here is held as no transfer when access returns", async () => {
  const run = context(true);
  run.host.seedRepositoryName("hey-proxie/other", "hey-proxie/moved");
  run.host.seedPushAccess("hey-proxie/moved", false);
  run.queueRun({ plannedRepo: "hey-proxie/other" });
  await run.check();
  assert.equal(run.holds()?.["hey-proxie/other"]?.movedTo, "hey-proxie/moved");
  run.host.seedPushAccess("hey-proxie/moved", true);
  run.at.now += PUSH_CHECK_EVERY_MS;
  await run.check();
  assert.equal(run.holds()?.["hey-proxie/other"], undefined);
});

test("HEY-392: a true answer releases no push hold, and a push that works releases an access hold", async () => {
  const run = context(true);
  run.store.set(holdRepository(run.store.get(), CLONE, { kind: "push", reason: "r", since: 1 }));
  await run.check();
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].kind, "push");
  run.store.set({ ...run.store.get(), repoHolds: { [CLONE]: { kind: "access", reason: "r", since: 1 } } });
  recordPushCheck(run.ctx, "NBF-1", { ok: true, repos: [CLONE] } as never);
  assert.equal(run.holds(), undefined);
});

test("HEY-392: release_repo refuses an access hold, which the board clears itself", async () => {
  const run = context(false);
  await run.check();
  const [status] = present(await repositoryHoldRoute({ store: run.store, clones: run.ctx.settings.clones, hostFile: "/work/no-such-host.json", origins: async () => ORIGIN, wake: () => {}, view: () => ({}) }, "POST", `/api/repo-holds/${CLONE}/release`), "the answer to the hold release request");
  assert.equal(status, 409);
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].kind, "access");
});

/** A pool that starts runs, over one queued run of the clone, whose host answers the push question as `canPushTo` does. */
function startingPool(canPushTo: PushQuestionAnswer) {
  const clone = temporaryDirectory("push-access-clone-");
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, OLD);
  host.seedPushAccess(OLD, true);
  Object.assign(host, { canPushTo });
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: clone } });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedRepo: CLONE })) });
  const dependencies = made.deps({ codeHost: host, originRun: async () => ({ status: 0, stdout: `https://github.com/${OLD}.git` }) });
  return { made, deps: dependencies, phase: () => made.entry("NBF-1").phase };
}

test("HEY-392: a pass does not start a run before the host has answered, and the answer wakes the pool to start it", async () => {
  const answer = Promise.withResolvers<boolean>();
  const run = startingPool(() => answer.promise);
  const pool = createKnownPool(run.made.store, run.deps);
  await pool.tick();
  assert.equal(run.phase(), "queued");
  answer.resolve(true);
  await pool.startReadsSettled();
  assert.notEqual(run.phase(), "queued");
});

test("HEY-392: a run whose repository the host answers no for stays queued and held", async () => {
  const run = startingPool(async () => false);
  await run.made.restart({ codeHost: run.deps.codeHost, originRun: run.deps.originRun }).tick();
  assert.equal(run.phase(), "queued");
  assert.equal(run.made.store.get().repoHolds?.[CLONE]?.kind, "access");
});

test("HEY-392: a push hold that no push access replaced is put back when access returns", async () => {
  const run = context(false);
  run.store.set(holdRepository(run.store.get(), CLONE, { kind: "push", reason: "branch rules", since: 1, by: "NBF-1" }));
  await run.check();
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].kind, "access");
  run.host.seedPushAccess(OLD, true);
  run.at.now += PUSH_CHECK_EVERY_MS;
  await run.check();
  assert.deepEqual(run.holds(), { [CLONE]: { kind: "push", reason: "branch rules", since: 1, by: "NBF-1" } });
});

test("HEY-392: a push that works on a moved repository leaves it held as a transfer", async () => {
  const run = context(false, NEW);
  await run.check();
  recordPushCheck(run.ctx, "NBF-1", { ok: true, repos: [CLONE] } as never);
  assert.equal(present(run.holds(), "the holds on the repositories of the run")[CLONE].kind, "transfer");
});

test("HEY-392: one read asks a clone's current name once, for the transfer check and the push question together", async () => {
  const run = context(true);
  await run.check();
  assert.deepEqual(run.host.calls.filter((call) => call.startsWith("currentRepositoryName")), [`currentRepositoryName ${OLD}`]);
});

/** The lines that say a repository is held, of those the board logged while `run` checked. */
async function heldLines(run: ReturnType<typeof context>): Promise<string[]> {
  const lines = await boardLogOf(run.check);
  return lines.filter((line) => line.includes("is held"));
}

/**
 * A pool over one clone and one queued run.
 *
 * @param can what the host answers for the name it now has
 * @param current the name the clone's repository has now
 */
function context(can: boolean | null, current: string = OLD) {
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, current);
  host.seedPushAccess(current, can);
  host.seedArchiveState(current, { archived: false, openPulls: 0 });
  const at = { now: 1000 };
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: `/repos/${CLONE}` }, now: () => at.now });
  const poolContext: PoolContext = newPoolContext(made.store, { settings: made.settings, source: {} as never, hook: { node: "/node", bin: "/bin.ts" }, herdr: () => "", now: () => at.now, codeHost: host } as unknown as PoolDependencies);
  const queueRun = (over: Partial<Entry>): Entry => {
    const queue = made.store.get();
    const entry = { ...queue.entries[0], plannedRepo: CLONE, ...over } as Entry;
    made.store.set({ ...queue, entries: [entry] });
    return entry;
  };
  const asked = () => host.calls.filter((call) => call.startsWith("canPushTo"));
  return { ...made, ctx: poolContext, host, at, queueRun, asked, check: () => checkTransfers(poolContext, ORIGIN), holds: () => made.store.get().repoHolds };
}

/** What the clone of `run` is held as, archived or not. */
const heldArchive = (run: ReturnType<typeof context>) => present(run.holds(), "the holds")[CLONE].archived;

/** An archive read that fails. */
const failedRead = async (): Promise<never> => {
  throw new Error("boom");
};

test("HEY-705: a refused repository that is archived is held as archived, and one log line says so over two hourly checks", async () => {
  const run = context(false);
  run.host.seedArchiveState(OLD, { archived: true, openPulls: 0 });
  const first = await heldLines(run);
  assert.equal(first.length, 1);
  assert.match(first[0], /agent-org is held: a11ign\/agent-org is archived, so nothing can be pushed to it/);
  run.at.now += PUSH_CHECK_EVERY_MS;
  run.host.seedArchiveState(OLD, { archived: true, openPulls: 2 });
  assert.deepEqual(await heldLines(run), []);
  assert.deepEqual(heldArchive(run), { openPulls: 2 });
});

test("HEY-705: a hold keeps what it said when the archive read gets no answer or fails, and says it again when the repository is unarchived", async () => {
  const run = context(false);
  run.host.seedArchiveState(OLD, { archived: true, openPulls: 1 });
  await run.check();
  run.host.seedArchiveState(OLD, null);
  run.at.now += PUSH_CHECK_EVERY_MS;
  assert.deepEqual(await heldLines(run), []);
  assert.deepEqual(heldArchive(run), { openPulls: 1 });
  run.host.readArchiveState = failedRead;
  run.at.now += PUSH_CHECK_EVERY_MS;
  await run.check();
  assert.deepEqual(heldArchive(run), { openPulls: 1 });
  run.host.readArchiveState = async () => ({ archived: false, openPulls: 1 });
  run.at.now += PUSH_CHECK_EVERY_MS;
  const again = await heldLines(run);
  assert.equal(again.length, 1);
  assert.match(again[0], /has no push access/);
  assert.equal(heldArchive(run), undefined);
});

test("HEY-705: an archive read that fails still holds the repository, and the hold says archived once it is read", async () => {
  const run = context(false);
  run.host.readArchiveState = failedRead;
  const before = await heldLines(run);
  assert.equal(before.length, 1);
  assert.equal(heldArchive(run), undefined);
  run.host.readArchiveState = async () => ({ archived: true, openPulls: 0 });
  run.at.now += PUSH_CHECK_EVERY_MS;
  const said = await heldLines(run);
  assert.equal(said.length, 1);
});

test("HEY-705: a refusal whose archive read got no answer is held, is not fresh enough to move a ticket, and is asked again after ten minutes", async () => {
  const run = context(false);
  run.host.seedArchiveState(OLD, null);
  await run.check();
  assert.equal(present(run.holds(), "the holds")[CLONE].kind, "access");
  assert.equal(isRefusalFresh(run.ctx, CLONE), false);
  run.host.seedArchiveState(OLD, { archived: false, openPulls: 0 });
  run.at.now += PUSH_CHECK_RETRY_MS;
  await run.check();
  assert.equal(run.asked().length, 2);
  assert.equal(isRefusalFresh(run.ctx, CLONE), true);
});

test("HEY-705: a host with no archive read answers a refusal as it did, fresh enough to move a ticket", async () => {
  const run = context(false);
  Object.assign(run.host, { readArchiveState: undefined });
  await run.check();
  assert.equal(isRefusalFresh(run.ctx, CLONE), true);
});

const NO_REFUSAL = [{ name: "can push there", can: true }, { name: "cannot ask", can: null }];

testEach("HEY-705: no archive read for a repository the board", NO_REFUSAL, async ({ can }) => {
  const run = context(can);
  await run.check();
  assert.deepEqual(run.host.calls.filter((call) => call.startsWith("readArchiveState")), []);
});
