/**
 * HEY-705: a held repository whose line leaves the host file's clones stops being held without a restart, its card with it.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { repositoryHeldItems } from "../../mcp/attention/repository-held.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import type { Release } from "../pool/index.types.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { refreshStartReads, startReadsSettled } from "../pool-start/pool-start-reads.ts";
import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { saveQueue } from "../queue-store/queue.ts";
import { createBoard } from "../server.ts";
import { clonesInForce } from "./live-clones.ts";
import type { Happened, HeldCase, Question } from "./live-clones.types.ts";
import { recordPushCheck } from "./push-hold.ts";
import { repositoryHoldRoute } from "./release-route.ts";

const CLONE = "agent-org";
const KEPT = "kept";
const NAME = "a11ign/agent-org";
const NEW = "hey-proxie/atomaut";
const HOUR_MS = 60 * 60_000;

const HOLDS: readonly HeldCase[] = [
  { name: "an access hold", hold: { kind: "access", reason: "r", since: 1, configured: NAME } },
  { name: "an access hold over a push hold", hold: { kind: "access", reason: "r", since: 1, configured: NAME, under: { kind: "push", reason: "p", since: 1 } } },
  { name: "a push hold", hold: { kind: "push", reason: "r", since: 1 } },
  { name: "a transfer hold", hold: { kind: "transfer", reason: "r", since: 1, configured: NAME, movedTo: NEW } },
];

const originOfRemoved = (): string => `https://github.com/${NAME}.git`;

const readsOrigins = async () => originOfRemoved;

const ignore = (): void => {};

const nothing = (): object => ({});

/**
 * The `origin` each clone of {@link board} names.
 *
 * @param folder the clone's folder
 */
const originRun = async (folder: string) => ({ status: 0, stdout: `https://github.com/a11ign/${folder.includes("kept-clone-") ? "kept" : "agent-org"}.git` });

const removedLines = (said: readonly string[]) => said.filter((line) => line.includes("no longer in the host file's clones")).map((line) => line.trimEnd());

testEach("HEY-705: at the next pass after its line leaves the host file, a repository with", HOLDS, async ({ hold }) => {
  const run = board({ [CLONE]: hold });
  run.list(KEPT);
  const said = await boardLogOf(run.pass);
  assert.equal(run.holds(), undefined);
  assert.deepEqual(repositoryHeldItems({ entries: [], repoHolds: run.holds() }), []);
  assert.deepEqual(removedLines(said).map((line) => line.slice(line.indexOf(`${CLONE}:`))), [`${CLONE}: it is no longer in the host file's clones, so it is no longer held`]);
  assert.ok(run.wakes.length > 0, "the release wakes the pool");
  run.at.now += HOUR_MS;
  assert.deepEqual(removedLines(await boardLogOf(run.pass)), []);
  assert.equal(run.holds(), undefined, "the hourly check does not hold it again");
});

test("HEY-705: a repository still listed stays held, and an owner/name hold is not released for being no clone", async () => {
  const hold = present(HOLDS[2], "the push hold").hold;
  const run = board({ [CLONE]: hold, "hey-proxie/other": hold });
  await run.pass();
  run.list(KEPT);
  await run.pass();
  assert.deepEqual(Object.keys(run.holds() ?? {}), ["hey-proxie/other"]);
});

test("HEY-705: a hold kept from before a restart, of a clone the board started without, is released", async () => {
  const run = board({ gone: present(HOLDS[2], "the push hold").hold });
  await run.pass();
  assert.equal(run.holds()?.gone, undefined);
});

testEach("HEY-705: a host file that cannot say releases nothing and is said once:", [
  { name: "not JSON", text: "{", reason: /JSON/ },
  { name: "no clones", text: "{}", reason: /it has no clones object/ },
  { name: "clones that is a list", text: `{ "clones": [] }`, reason: /it has no clones object/ },
  { name: "clones that is text", text: `{ "clones": "agent-org" }`, reason: /it has no clones object/ },
  { name: "clones that is null", text: `{ "clones": null }`, reason: /it has no clones object/ },
  { name: "a file that is null", text: "null", reason: /it has no clones object/ },
], async ({ text, reason }) => {
  const hold = present(HOLDS[2], "the push hold").hold;
  const run = board({ [CLONE]: hold });
  run.codeHost.seedPushAccess(NAME, null);
  run.write(text);
  const said = await boardLogOf(async () => { await run.pass(); await run.pass(); });
  assert.deepEqual(run.holds(), { [CLONE]: hold });
  const unread = said.filter((line) => line.includes("was not read for its clones"));
  assert.equal(unread.length, 1);
  assert.match(unread[0], reason);
  run.list(CLONE, KEPT);
  await run.pass();
  run.write(text);
  const again = await boardLogOf(run.pass);
  assert.equal(again.filter((line) => line.includes("was not read for its clones")).length, 1, "said again after a good read");
});

test("HEY-705: an empty clones object is a real answer", async () => {
  const run = board({ [CLONE]: present(HOLDS[2], "the push hold").hold });
  run.write(`{ "clones": {} }`);
  await run.pass();
  assert.equal(run.holds(), undefined);
});

test("HEY-705: a removed clone is not asked about, and a line put back is asked about at once", async () => {
  const run = board();
  await run.pass();
  assert.equal(run.asked(), 1);
  assert.equal(run.holds()?.[CLONE]?.kind, "access");
  const named = () => run.codeHost.calls.filter((call) => call === `currentRepositoryName ${NAME}`).length;
  const namedBefore = named();
  run.list(KEPT);
  await run.pass();
  assert.deepEqual(Object.keys(clonesInForce(run.context)), [KEPT]);
  assert.deepEqual(Object.keys(run.context.settings.clones), [CLONE, KEPT], "the board's own clones are not changed");
  run.list(CLONE, KEPT);
  await run.pass();
  await run.pass();
  assert.equal(run.asked(), 2);
  assert.ok(named() > namedBefore, "the transfer check asks it again too");
  assert.equal(run.holds()?.[CLONE]?.kind, "access");
});

test("HEY-705: a removed clone is not asked about when the hour has passed", async () => {
  const run = board();
  await run.pass();
  run.list(KEPT);
  await run.pass();
  run.at.now += HOUR_MS;
  await run.pass();
  assert.equal(run.asked(), 1);
});

testEach("HEY-705: an answer under way when the line went records no hold:", [
  { name: "the name, for a transfer", question: "currentRepositoryName", answered: NEW },
  { name: "whether the board can push", question: "canPushTo", answered: false },
], async ({ question, answered }) => {
  const run = board();
  const asked = Promise.withResolvers<undefined>();
  const answer = Promise.withResolvers<undefined>();
  const host = run.codeHost as unknown as Record<string, Question>;
  const real = host[question].bind(host);
  host[question] = async (name, ...rest) => {
    if (name !== NAME) return real(name, ...rest);
    asked.resolve(undefined);
    await answer.promise;
    return answered;
  };
  refreshStartReads(run.context, async () => {});
  await asked.promise;
  await until(() => !run.context.startReads.reading.has("clones"));
  run.list(KEPT);
  refreshStartReads(run.context, async () => {});
  await until(() => !Object.hasOwn(clonesInForce(run.context), CLONE));
  answer.resolve(undefined);
  await startReadsSettled(run.context);
  assert.deepEqual(Object.keys(run.holds() ?? {}), []);
});

test("HEY-705: a push refused for a run still working in a removed clone holds nothing", async () => {
  const run = board();
  run.list(KEPT);
  await run.pass();
  recordPushCheck(run.context, "NBF-1", { ok: false, repo: CLONE, error: "remote: Permission denied: The requested URL returned error: 403" });
  assert.deepEqual(Object.keys(run.holds() ?? {}), []);
  recordPushCheck(run.context, "NBF-1", { ok: false, repo: KEPT, error: "remote: Permission denied: The requested URL returned error: 403" });
  assert.deepEqual(Object.keys(run.holds() ?? {}), [KEPT], "a listed clone is held as before");
});

test("HEY-705: a release by the clones read alone wakes the pool, and one read is out at a time", async () => {
  const run = board();
  await run.pass();
  run.store.set({ ...run.store.get(), repoHolds: { [CLONE]: present(HOLDS[2], "the push hold").hold } });
  run.list(KEPT);
  const before = run.wakes.length;
  await run.pass();
  assert.equal(run.wakes.length, before + 1);
  refreshStartReads(run.context, async () => {});
  const out = run.context.startReads.pending.size;
  refreshStartReads(run.context, async () => {});
  assert.equal(run.context.startReads.pending.size, out);
  await startReadsSettled(run.context);
});

test("HEY-705: a pool given no host file, with none named, reads the one under the home directory", async () => {
  const home = temporaryDirectory("live-clones-home-");
  mkdirSync(join(home, ".atomaut"));
  writeFileSync(join(home, ".atomaut", "host.json"), `{ "clones": {} }`);
  const putBack = setEnvironment({ HOME: home, ATOMAUT_HOST: "" });
  const run = board({ [CLONE]: present(HOLDS[2], "the push hold").hold });
  const context = newPoolContext(run.store, run.deps({ hostFile: undefined, codeHost: run.codeHost, originRun }));
  refreshStartReads(context, async () => {});
  await startReadsSettled(context);
  putBack();
  assert.equal(run.holds()?.[CLONE], undefined);
});

test("HEY-705: the board's release route reads the host file the board was given", async () => {
  const run = board();
  run.list(KEPT);
  const queuePath = join(temporaryDirectory("live-clones-route-"), "queue.json");
  const hold = present(HOLDS[0], "the access hold").hold;
  saveQueue(queuePath, { entries: [], max: 3, paused: false, repoHolds: { [CLONE]: hold } });
  const served = createBoard({ settings: run.settings, source: createFakeTracker(), codeHost: run.codeHost, key: "a".repeat(48), queuePath, choicePath: `${queuePath}.choice`, hostPath: run.hostFile, pool: run.pool, now: () => 100 });
  const [status] = await served.api("POST", `/api/repo-holds/${CLONE}/release`, { body: {} });
  assert.equal(status, 200);
});

testEach("HEY-705: release_repo clears, for a clone the host file no longer lists,", HOLDS, async ({ hold }) => {
  const run = board({ [CLONE]: hold });
  run.list(KEPT);
  const answer = await release(run);
  assert.equal(answer?.[0], 200);
  assert.equal(run.holds(), undefined);
});

testEach("HEY-705: release_repo still refuses, for a clone the host file lists,", HOLDS.filter(({ hold }) => hold.kind !== "push"), async ({ hold }) => {
  const run = board({ [CLONE]: hold });
  const answer = await release(run);
  assert.equal(answer?.[0], 409);
  assert.deepEqual(run.holds(), { [CLONE]: hold });
});

test("HEY-705: release_repo keeps its refusal when the host file cannot be read", async () => {
  const hold = present(HOLDS[0], "the access hold").hold;
  const run = board({ [CLONE]: hold });
  run.write("{");
  const answer = await release(run);
  assert.equal(answer?.[0], 409);
});

/** The release route for the first clone of `run`, with the clones the board started with. */
function release(run: ReturnType<typeof board>) {
  const dependencies = { store: run.store, clones: run.context.settings.clones, hostFile: run.hostFile, origins: readsOrigins, wake: ignore, view: nothing };
  return repositoryHoldRoute(dependencies, "POST", `/api/repo-holds/${CLONE}/release`);
}

/** Set the environment variables `values`, and answer the function that puts the earlier ones back. */
function setEnvironment(values: Readonly<Record<string, string>>): Release {
  const before = Object.keys(values).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, values);
  return () => { for (const [name, value] of before) restore(name, value); };
}

/** Put the environment variable `name` back to `value`, unset when it had none. */
function restore(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

/** Give the event loop turns until `isDone`, and fail rather than wait for good. */
async function until(isDone: Happened): Promise<void> {
  for (let turn = 0; turn < 1000 && !isDone(); turn += 1) await setTimeout(1);
  assert.ok(isDone(), "it happened within a second");
}

/** A pool over two clones, with the host file that lists them, and a code host that refuses every push to the first. It starts with `holds` on its queue. */
function board(holds: Record<string, RepositoryHold> = {}) {
  const hostFile = join(temporaryDirectory("live-clones-"), "host.json");
  const clones = { [CLONE]: temporaryDirectory("removed-clone-"), [KEPT]: temporaryDirectory("kept-clone-") };
  const write = (text: string) => writeFileSync(hostFile, text);
  const list = (...keys: string[]) => {
    const listed = keys.map((key) => [key, "/x"]);
    write(JSON.stringify({ clones: Object.fromEntries(listed) }));
  };
  list(CLONE, KEPT);
  const codeHost = createFakeCodeHost();
  codeHost.seedRepositoryName(NAME, NAME);
  codeHost.seedRepositoryName("a11ign/kept", "a11ign/kept");
  codeHost.seedPushAccess(NAME, false);
  codeHost.seedPushAccess("a11ign/kept", true);
  const at = { now: 1000 };
  const made = poolFixture({ keys: [], clones, now: () => at.now });
  made.store.set({ ...made.store.get(), repoHolds: holds });
  const dependencies = made.deps({ hostFile, codeHost, originRun });
  const context = newPoolContext(made.store, dependencies);
  const wakes: number[] = [];
  const pass = async () => {
    refreshStartReads(context, async () => { wakes.push(at.now); });
    await startReadsSettled(context);
  };
  const asked = () => codeHost.calls.filter((call) => call === `canPushTo ${NAME}`).length;
  return { ...made, codeHost, context, hostFile, list, write, pass, at, asked, wakes, holds: () => made.store.get().repoHolds };
}

