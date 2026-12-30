import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { freePort } from "../../monitoring/store-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { PluginModule } from "../../plugins/manifest/module.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { answerCall } from "../board-thread.ts";
import { pluginsApi } from "../plugin-settings/plugins-api.ts";
import type { PluginsAnswer, PluginsSeam } from "../plugin-settings/plugins-api.types.ts";
import { serveRequests } from "../request-thread.ts";
import type { BoardPort } from "../request-thread.types.ts";
import { createBoard } from "../server.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import type { RequestThreadData } from "../thread-messages.ts";
import { REQUEST_THREAD } from "../thread-messages.ts";
import type { Answered, BoardListener, Condition, Instance, InstanceHolds, Plugin, SecretBody, SharedPlugin } from "./plugin-changes.types.ts";

const KEY = "a".repeat(48);
const TOKEN = "lin_api_0a1b2c3d4e5fONETHREAD";
const LINEAR = present(defaultCatalog().plugins.find(({ name }) => name === "linear"), "the linear plugin in the catalog");
const NEVER = async () => new Promise<never>(() => undefined);
const QUIET: BoardListener = () => undefined;
const QUIET_STOP = () => undefined;

test("HEY-570: an action runs the checks once, in the request thread, and so does a refused one", async () => withInstance(async (started) => {
  const { read, settled } = started;
  const { bases } = await read();
  await settled();
  for (const action of [["an action", "tailscale", 200], ["a refused action", "no-such-plugin", 400]] as const) {
    await assertRunsOnce(started, action, bases["host.json"]);
  }
}));

test("HEY-570: a check late on a read and late again after a secret is the second in a row, in the banner and on the card", async () => withInstance(async ({ setNext, logged, read, linear, save }) => {
  setNext("late");
  await read();
  await until(() => logged.length > 0, "the first miss was logged");
  const { body } = await save(TOKEN);
  assert.equal(body.unread, null);
  assert.deepEqual(body.checks?.map(({ detail }) => detail), ["its checks did not finish within 0.05 seconds"]);
  const card = await linear();
  assert.deepEqual(card.checks, body.checks);
  assert.equal(logged.filter((line) => line.endsWith("level=info")).length, 1);
  assert.equal(logged.length, 1);
}, 50));

test("HEY-570: a first miss after a secret is not read yet in the banner and on the card, and logged once", async () => withInstance(async ({ setNext, logged, linear, save }) => {
  setNext("late");
  const { body } = await save(TOKEN);
  assert.equal(body.checks, null);
  assert.match(body.unread ?? "", /^linear's check is not read yet/);
  const card = await linear();
  assert.match(card.unread ?? "", /^Not read yet/);
  assert.equal(logged.length, 1);
}, 50));

test("HEY-570: a saved secret's check runs after the store and after the runs under way, and no line or answer holds the value", async () => withInstance(async ({ plugin, setNext, logged, board, keyFile, ask, read, linear, save }) => {
  setNext("held");
  await read();
  await until(() => plugin.runs === 1, "a run is under way");
  await ask("/api/plugins?check");
  const saved = save(TOKEN);
  await until(() => board.answered() === 1, "the secret is stored");
  await sleep(20);
  for (const run of [1, 2]) {
    await until(() => plugin.releases.length === run, `run ${run} started`);
    plugin.releases[run - 1]();
  }
  const { status, body } = await saved;
  assert.deepEqual([status, body.checks?.map(({ detail }) => detail)], [200, ["run 2: Linear refused <redacted>"]]);
  await sleep(50);
  assert.equal(plugin.runs, 2, "the ask that waited got no run of its own, so the save waited for two");
  const after = await linear();
  assert.deepEqual(after.checks, body.checks);
  const { checkedAt } = await read();
  assert.deepEqual([body.said, body.checkedAt], [`stored key.path of linear in the file ${keyFile}`, checkedAt], "what was stored, and when its check finished");
  for (const [what, text] of [["the answer", JSON.stringify(body)], ["a read after it", JSON.stringify(after)], ["the log", logged.join("\n")]]) assert.equal(text.includes(TOKEN), false, `${what} does not carry it`);
}));

test("HEY-570: a run started after the store, before the request thread is told of it, is said without the value", async () => withInstance(async ({ plugin, setNext, logged, board, ask, save }) => {
  setNext("held");
  const deliver = board.holdAnswers();
  const saved = save(TOKEN);
  await until(() => board.answered() === 1, "the secret is stored");
  await ask("/api/plugins?check");
  await until(() => plugin.releases.length === 1, "a run that reads the stored value is under way");
  deliver();
  await sleep(20);
  for (const run of [1, 2]) {
    await until(() => plugin.releases.length === run, `run ${run} started`);
    plugin.releases[run - 1]();
  }
  await saved;
  assert.ok(logged.some((line) => line.includes("run 1: Linear refused <redacted>")));
  assert.equal(logged.join("\n").includes(TOKEN), false);
}));

test("HEY-591: a run that ends before the request thread hears the secret was stored is said without it", async () => withInstance(async ({ plugin, setNext, logged, board, ask, read, linear, save }) => {
  setNext("held");
  const deliver = board.holdAnswers();
  const saved = save(TOKEN);
  await until(() => board.answered() === 1, "the secret is stored");
  await ask("/api/plugins?check");
  await until(() => plugin.releases.length === 1, "a run that reads the stored value is under way");
  plugin.releases[0]();
  await until(async () => {
    const card = await linear();
    return card.checks.length > 0;
  }, "the run has ended and is read");
  const card = await linear();
  assert.deepEqual(card.checks.map(({ detail }) => detail), ["run 1: Linear refused <redacted>"]);
  const answer = await read();
  assert.equal(JSON.stringify(answer).includes(TOKEN), false, "the read does not carry it");
  assert.ok(logged.some((line) => line.includes("run 1: Linear refused <redacted>")));
  assert.equal(logged.join("\n").includes(TOKEN), false, "nor does the log");
  setNext("pass");
  deliver();
  await saved;
}));

test("HEY-570: a refused secret is a 400 with its sentence, and starts no checks", async () => withInstance(async ({ plugin, ask, save }) => {
  const { status, body } = await save("has space");
  assert.equal(status, 400);
  assert.match(body.error ?? "", /one line with no space/);
  const unknown = await ask<SecretBody>("/api/plugins/secret", { name: "no-such-plugin", setting: "key.path", value: TOKEN, base: "" });
  assert.deepEqual([unknown.status, typeof unknown.body.error], [400, "string"], "refused by the store, after the request's shape passed");
  await ask("/api/plugins/action");
  await sleep(50);
  assert.equal(plugin.runs, 0, "and only a POST changes what the checks find");
}));

test("HEY-570: after a secret's check, an ask during a run gets a run of its own, and a later secret still waits for two at most", async () => withInstance(async (started) => {
  const { plugin, setNext, ask, save } = started;
  await save(TOKEN);
  setNext("held");
  await ask("/api/plugins?check");
  await until(() => plugin.releases.length === 1, "a run is under way");
  await ask("/api/plugins?check");
  plugin.releases[0]();
  await until(() => plugin.releases.length === 2, "the second ask got its run");
  await assertSaveWaitsForOneMore(started);
}));

/**
 * Runs `holds` against a started instance, and stops it.
 * @param holds what the test does with the instance
 * @param limitMs the time limit of a plugin's check, the board's own when not given
 */
async function withInstance(holds: InstanceHolds, limitMs?: number): Promise<void> {
  const started = await instance(limitMs);
  try {
    await holds(started);
  } finally {
    started.stop();
  }
}

/**
 * The request thread on a free port, over a real board, both over one stand-in linear plugin and one captured log.
 * @param limitMs the time limit of a plugin's check, the board's own when not given
 */
async function instance(limitMs?: number) {
  const { home, agentOrgHome, keyFile, hostPath, settings } = scratchHost();
  const { plugin, module, setNext } = sharedPlugin(keyFile);
  const logged: string[] = [];
  const seam: PluginsSeam = {
    load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), messaging: { state: async () => ({ provider: null, why: "off" }), checks: async () => [] },
    version: "v1.2.3", log: (line) => { logged.push(line); }, limitMs, outgoing: async () => ({ machineName: null, release: () => ({ ok: true, detail: "" }) }),
    secrets: { home, agentOrgHome, platform: "linux", security: async () => ({ status: 0, stdout: "", stderr: "" }) },
  };
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  const paths = { queuePath: join(home, "queue.json"), choicePath: join(home, "choice.json"), hostPath };
  const made = createBoard({ settings, source: createFakeTracker([]), codeHost: createFakeCodeHost(), key: KEY, ...paths, pool, next: () => null, plugins: seam });
  const board = boardThread(made);
  const port = await freePort();
  const data: RequestThreadData = { role: REQUEST_THREAD, settings: { ...settings, port }, key: KEY, claimant: claimantOf(settings), paths, toolVersion: "v1.2.3", agentOrgVersion: "0.1.0",
    snapshot: { queue: { max: 2, paused: false, entries: [] } } as unknown as RequestThreadData["snapshot"] };
  const server = await serveRequests(data, board.port, { every: () => QUIET_STOP, plugins: pluginsApi({ hostPath, settings, seam }), tracker: createFakeTracker([]) });
  await board.listening;
  const stop = () => {
    server.closeAllConnections();
    server.close();
  };
  return { plugin, setNext, logged, board, keyFile, stop, ...requestsOn(port) };
}

/** A scratch home with its host file, which names the linear key's file. */
function scratchHost() {
  const home = temporaryDirectory("plugin-changes-");
  const agentOrgHome = join(home, ".agent-org");
  mkdirSync(agentOrgHome, { recursive: true });
  const keyFile = join(agentOrgHome, "linear.key");
  const hostPath = join(agentOrgHome, "host.json");
  const providers = { tracker: { provider: "linear", enabled: true, key: { path: keyFile } }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };
  const declared = { clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: join(home, "state"), tickets: { providers } };
  writeFileSync(hostPath, JSON.stringify(declared));
  return { home, agentOrgHome, keyFile, hostPath, settings: parseTicketSettings(declared) };
}

/**
 * The linear plugin whose check quotes the key file as it was when the check started, as a careless check might.
 * @param keyFile the file the check reads
 */
function sharedPlugin(keyFile: string): SharedPlugin {
  const plugin: Plugin = { next: "pass", runs: 0, releases: [] };
  const doctorChecks = () => {
    plugin.runs += 1;
    const rows = [{ name: "tracker key", ok: false, detail: `run ${plugin.runs}: Linear refused ${keyIn(keyFile)}`, fix: "make a new key" }];
    if (plugin.next === "late") return NEVER();
    if (plugin.next === "pass") return rows;
    return new Promise((done) => { plugin.releases.push(() => done(rows)); });
  };
  return { plugin, module: { doctorChecks } as unknown as PluginModule, setNext: (next) => { plugin.next = next; } };
}

const keyIn = (file: string): string => {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return "no key";
  }
};

/**
 * A board thread that answers each forwarded call through `answerCall` on a real board, and counts the calls it has carried out. `holdAnswers` keeps the answers back until it is released.
 * @param made the board the calls are answered on
 */
function boardThread(made: ReturnType<typeof createBoard>) {
  let tell = QUIET;
  let answered = 0;
  let delivery = Promise.resolve();
  const { promise: listening, resolve: heard }: PromiseWithResolvers<void> = Promise.withResolvers();
  const port: BoardPort = {
    on: (_event, listener) => { tell = listener; },
    postMessage: (message) => {
      if (message.kind === "listening") heard();
      else if (message.kind === "call") void answerCall(made, message).then(async (answer) => {
        answered += 1;
        await delivery;
        tell(answer);
      });
    },
  };
  const holdAnswers = () => {
    const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
    delivery = promise;
    return resolve;
  };
  return { port, listening, answered: () => answered, holdAnswers };
}

/**
 * The page's requests of the instance on `port`.
 * @param port the instance's port
 */
function requestsOn(port: number) {
  const ask = async <T>(path: string, body?: object): Promise<Answered<T>> => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: body === undefined ? "GET" : "POST", headers: { "x-ticket-token": KEY }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as T };
  };
  const read = async () => {
    const answer = await ask<PluginsAnswer>("/api/plugins");
    return answer.body;
  };
  const linear = async () => {
    const answer = await read();
    return present(answer.concerns.flatMap(({ plugins }) => plugins).find(({ name }) => name === "linear"), "linear in the read");
  };
  const save = (value: string) => ask<SecretBody>("/api/plugins/secret", { name: "linear", setting: "key.path", value, base: "" });
  const settled = () => until(async () => {
    const answer = await read();
    return !answer.checking;
  }, "the checks ended");
  return { ask, read, linear, save, settled };
}

/**
 * Takes one plugin action and checks that the checks ran once after it.
 * @param started the instance the action is taken on
 * @param started.plugin the stand-in plugin, which counts its runs
 * @param started.ask makes a request of the instance
 * @param started.settled waits for the checks to end
 * @param action what it is called in a failure, the plugin it names and the status expected
 * @param base the base of the host file the action writes
 */
async function assertRunsOnce({ plugin, ask, settled }: Instance, action: readonly [string, string, number], base: string | undefined): Promise<void> {
  const [what, name, status] = action;
  const before = plugin.runs;
  const done = await ask("/api/plugins/action", { action: "disable", name, base });
  assert.equal(done.status, status, what);
  await until(() => plugin.runs > before, `${what} ran the checks`);
  await settled();
  await sleep(100);
  assert.equal(plugin.runs, before + 1, `${what} ran them once`);
}

/**
 * With a run under way and an ask waiting on it, saves a secret and checks that only the secret's own run follows.
 * @param started the instance, whose second held run is under way
 * @param started.plugin the stand-in plugin, which counts its runs
 * @param started.ask makes a request of the instance
 * @param started.save saves a secret
 * @param started.board the stand-in board thread
 */
async function assertSaveWaitsForOneMore({ plugin, ask, save, board }: Instance): Promise<void> {
  await ask("/api/plugins?check");
  const saved = save(TOKEN);
  await until(() => board.answered() === 2, "the secret is stored");
  await sleep(20);
  plugin.releases[1]();
  await until(() => plugin.releases.length === 3, "the secret's run");
  plugin.releases[2]();
  await saved;
  await sleep(50);
  assert.equal(plugin.releases.length, 3, "no run of the waiting ask's own");
}

/**
 * Waits, for five seconds at most, until `isMet` holds.
 * @param isMet what is waited for
 * @param what how a failure names it
 */
async function until(isMet: Condition, what: string): Promise<void> {
  for (let poll = 0; poll < 1000; poll += 1) {
    if (await isMet()) return;
    await sleep(5);
  }
  assert.fail(`never happened: ${what}`);
}
