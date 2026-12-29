import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PluginDependencies, PluginModule } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { claudePluginsOf, FRESH_MS, pluginsApi } from "./plugins-api.ts";
import type { ApiParts, ClaudeFacts, Clock, Gate, GatedSeam, Script } from "./plugins-api.types.ts";

const RECORD = "/record.json";
const CACHE = "/cache/a11ign/1.0.0";
const MANIFEST = `${CACHE}/.claude-plugin/plugin.json`;
const BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };
const declared = (needs: object = {}) => JSON.stringify({ name: "a11ign", metadata: { agentOrg: { contract: "1.0", agentOrg: ">=0.0.0 <1.0.0", provides: { writer: { skill: "a11ign:create-ticket" } }, needs } } });

const USER_INSTALL = { version: 2, plugins: { "a11ign@m": [{ scope: "user", installPath: CACHE }] } };

test("A11-201: the answer carries the Claude plugins the host file lists, each with its install, its contract and its fix", async () => {
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, {});
  const none = await api.read();
  assert.deepEqual(none.claude, { readable: true, plugins: [] }, "a host file that lists none has none");
  write({ plugins: ["a11ign@m", "absent@m"] });
  const { claude } = await api.read();
  assert.equal(claude.readable, true);
  assert.deepEqual(claude.plugins.map(({ entry, name, loads }) => [entry, name, loads]), [["a11ign@m", "a11ign", true], ["absent@m", "absent", false]]);
  assert.deepEqual(claude.plugins[0].installs, [{ scope: "user", projectPath: null }]);
  assert.equal(claude.plugins[0].contract?.provides.writer?.skill, "a11ign:create-ticket");
  assert.match(claude.plugins[1].why ?? "", /^absent@m is not installed: install it for every folder with `claude plugin install absent@m --scope user`\.$/);
  assert.equal(claude.plugins[1].contract, null);
});

test("A11-201: the Claude plugins are read from the host file as it is now, not as the board started", async () => {
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, {});
  const first = await api.read();
  assert.equal(first.claude.plugins.length, 0);
  write({ plugins: ["a11ign@m"] });
  const second = await api.read();
  assert.deepEqual(second.claude.plugins.map(({ entry }) => entry), ["a11ign@m"]);
});

test("A11-201: a contract row of a Claude plugin is in the answer with the plugin it is about", async () => {
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared({ commands: ["gh"] }), onPath: false }, {});
  write({ plugins: ["a11ign@m"] });
  const { claude } = await api.read();
  assert.deepEqual(claude.plugins[0].rows.map(({ plugin, kind }) => [plugin, kind]), [["a11ign@m", "command-need"]]);
});

test("A11-201: attention is 0 when every plugin is whole, and counts a Claude plugin that is not installed, one whose health is unknown, and one with a contract row", async () => {
  const whole = apiOver({}, { record: USER_INSTALL, manifest: declared() }, {});
  whole.write({ plugins: ["a11ign@m"] });
  const wholeAnswer = await whole.api.read();
  assert.equal(wholeAnswer.attention, 0);

  const missing = apiOver({}, { record: USER_INSTALL, manifest: declared() }, {});
  missing.write({ plugins: ["a11ign@m", "absent@m"] });
  const missingAnswer = await missing.api.read();
  assert.equal(missingAnswer.attention, 1, "absent@m is not installed");

  const unreadable = apiOver({}, {}, {});
  unreadable.files[RECORD] = "not json";
  unreadable.write({ plugins: ["a11ign@m", "other@m"] });
  const unknown = await unreadable.api.read();
  assert.deepEqual([unknown.claude.readable, unknown.claude.plugins.map(({ loads }) => loads), unknown.attention], [false, [null, null], 2], "health unknown counts, one each");

  const mismatch = apiOver({}, { record: USER_INSTALL, manifest: declared({ commands: ["gh"] }), onPath: false }, {});
  mismatch.write({ plugins: ["a11ign@m"] });
  const mismatchAnswer = await mismatch.api.read();
  assert.equal(mismatchAnswer.attention, 1);
});

test("A11-201: attention counts an atomaut plugin whose doctor check fails together with the Claude plugins, from the one read", async () => {
  const linear = present(defaultCatalog().plugins.find(({ name }) => name === "linear"), "the linear plugin in the catalog");
  const failing = { plugin: linear, module: { doctorChecks: () => [{ name: "token", ok: false, detail: "no token", fix: "set one" }] } as unknown as PluginModule };
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, { seam: { load: async () => ({ loaded: [], unbuilt: [failing], refusals: [] }) } });
  write({ plugins: ["a11ign@m", "absent@m"] });
  await api.check();
  const answer = await api.read();
  assert.deepEqual([answer.concerns.flatMap(({ plugins }) => plugins).filter(({ checks }) => checks.some(({ ok }) => !ok)).map(({ name }) => name), answer.attention], [["linear"], 2]);
});

test("A11-274: the board says a failing plugin row once on its log, though the checks run again, and again when what it says changes", async () => {
  const github = present(defaultCatalog().plugins.find(({ name }) => name === "github"), "the github plugin in the catalog");
  let detail = "1 of 17 repositories have no merge flow: a11ign/.github: auto-merge is not allowed";
  const module = { doctorChecks: () => [{ name: "merge flow", ok: false, detail, fix: "turn on auto-merge" }] } as unknown as PluginModule;
  const said: string[] = [];
  const { api } = apiOver({}, {}, { seam: { load: async () => ({ loaded: [], unbuilt: [{ plugin: github, module }], refusals: [] }), log: (line) => { said.push(line); } } });
  await api.check();
  await api.check();
  assert.deepEqual(said, [`plugin github: merge flow fails: ${detail} (fix: turn on auto-merge)`]);
  detail = "1 of 18 repositories have no merge flow: a11ign/new: auto-merge is not allowed";
  await api.check();
  assert.equal(said.length, 2);
  assert.match(said[1], /a11ign\/new/);
});

test("A11-201: claudePluginsOf keeps a plugin without a readable contract, named by its entry", () => {
  const states = { readable: true, plugins: [{ plugin: "nbl-ui@applied-ai", installs: [], loads: false, why: "x", installPath: null }] };
  assert.deepEqual(claudePluginsOf({ states, unreachable: ["x"], rows: [], contracts: [] }), { readable: true, plugins: [{ entry: "nbl-ui@applied-ai", name: "nbl-ui", loads: false, why: "x", installs: [], contract: null, rows: [] }] });
});

const LINEAR = present(defaultCatalog().plugins.find(({ name }) => name === "linear"), "the linear plugin in the catalog");
/**
 * A seam whose linear plugin's checks wait until the test releases them, counting each run, on a clock the test moves.
 * @param clock the clock the seam reads the time from, which the test moves
 * @param clock.at the time the seam reports, in milliseconds
 */
function gatedSeam(clock: Clock): GatedSeam {
  const gate: Gate = { runs: 0, release: () => undefined };
  const doctorChecks = () => {
    gate.runs += 1;
    return new Promise((done) => { gate.release = () => done([{ name: "token", ok: false, detail: "no token", fix: "set one" }]); });
  };
  const module = { doctorChecks } as unknown as PluginModule;
  return { gate, seam: { load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), now: () => clock.at } };
}
const linearChecks = (answer: Awaited<ReturnType<ReturnType<typeof pluginsApi>["read"]>>) => present(answer.concerns.flatMap(({ plugins }) => plugins).find(({ name }) => name === "linear"), "the linear plugin in the answer").checks;
/** Lets the checks started reach the plugin, or the checks released be kept. */
const settle = () => new Promise((done) => { setTimeout(done, 10); });
/**
 * Checks that one run of the checks started, for `why`, lets it finish, and answers the read after it.
 * @param api the API to read after the run
 * @param gate the gate the run's checks wait on
 * @param why what the test expects of the run, said when it is wrong
 */
async function readAfterTheFirstRun(api: ReturnType<typeof pluginsApi>, gate: Gate, why: string) {
  await settle();
  assert.equal(gate.runs, 1, why);
  await finish(gate);
  return api.read();
}
/**
 * Lets the running checks finish and be kept.
 * @param gate the gate the running checks wait on
 */
async function finish(gate: Gate): Promise<void> {
  await settle();
  gate.release();
  await settle();
}

test("A11-270: a read never waits on the checks: a cold read answers at once with checkedAt null, no check rows and checking true", async () => {
  const clock = { at: Date.parse("2026-10-25T14:00:00Z") };
  const { seam, gate } = gatedSeam(clock);
  const { api } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, { seam });
  const cold = await api.read();
  assert.deepEqual([cold.checkedAt, cold.checking, linearChecks(cold)], [null, true, []]);
  const warm = await readAfterTheFirstRun(api, gate, "the read started the checks");
  assert.deepEqual([warm.checkedAt, warm.checking, linearChecks(warm).map(({ name }) => name), warm.attention], ["2026-10-25T14:00:00.000Z", false, ["token"], 1]);
  assert.equal(gate.runs, 1, "fresh checks are answered from memory, not run again");
});

test("A11-270: an API made warm, as the board makes it at its start, starts the checks before any read, so the first read finds them", async () => {
  const { seam, gate } = gatedSeam({ at: Date.parse("2026-10-25T14:00:00Z") });
  const { api } = apiOver({}, {}, { seam, options: { warm: true } });
  const first = await readAfterTheFirstRun(api, gate, "started with no read");
  assert.deepEqual([first.checkedAt, first.checking, linearChecks(first).map(({ name }) => name)], ["2026-10-25T14:00:00.000Z", false, ["token"]]);
  assert.equal(gate.runs, 1, "the first read answers the checks already run");
});

test("A11-270: only one run of the checks at a time: reads while they run share it", async () => {
  const { seam, gate } = gatedSeam({ at: 0 });
  const { api } = apiOver({}, {}, { seam });
  await Promise.all([api.read(), api.read(), api.read()]);
  await settle();
  assert.equal(gate.runs, 1);
  await finish(gate);
});

test("A11-270: the checks run again behind the page when they are older than FRESH_MS, and the read meanwhile answers the last ones with their age", async () => {
  const clock = { at: Date.parse("2026-10-25T14:00:00Z") };
  const { seam, gate } = gatedSeam(clock);
  const { api } = apiOver({}, {}, { seam });
  await api.read();
  await finish(gate);
  clock.at += FRESH_MS - 1;
  const idle = await api.read();
  assert.equal(idle.checking, false);
  clock.at += 1;
  const stale = await api.read();
  await settle();
  assert.deepEqual([gate.runs, stale.checking, stale.checkedAt, linearChecks(stale).length], [2, true, "2026-10-25T14:00:00.000Z", 1], "the last checks are answered while the new ones run");
  await finish(gate);
  const done = await api.read();
  assert.equal(done.checkedAt, "2026-10-25T14:01:00.000Z");
});

test("A11-270: a change to the host file runs the checks again, and the plugins themselves are read from the file as it is now", async () => {
  const { seam, gate } = gatedSeam({ at: 0 });
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, { seam });
  await api.read();
  await finish(gate);
  write({ plugins: ["a11ign@m"] });
  const changed = await api.read();
  await settle();
  assert.deepEqual([gate.runs, changed.checking, changed.claude.plugins.map(({ entry }) => entry)], [2, true, ["a11ign@m"]]);
  await finish(gate);
});

test("A11-270, HEY-570: an action starts no checks, its answer is unchanged, and the next read finds the file it wrote", async () => {
  const { seam, gate } = gatedSeam({ at: 0 });
  const { api, hostPath, released } = apiOver({}, {}, { seam });
  const before = await api.read();
  await finish(gate);
  const done = await api.act({ action: "disable", name: "tailscale", base: before.bases["host.json"] });
  assert.match(done.said, /^disabled tailscale/);
  assert.deepEqual(released, ["tailscale"], "the stand-in, not the machine, was asked to release the serve");
  await settle();
  assert.equal(gate.runs, 1, "the action started no checks");
  const after = await api.read();
  assert.equal(after.checking, true);
  assert.equal(after.concerns.find(({ concern }) => concern === "exposure")?.plugins.find(({ name }) => name === "tailscale")?.state, "disabled", "the plugins are loaded from the file the action wrote");
  assert.match(readFileSync(hostPath, "utf8"), /"enabled": false/);
  await finish(gate);
});

test("A11-270: a read that asks for fresh checks runs them again though the last are fresh, and again after a run that started before it asked", async () => {
  const { seam, gate } = gatedSeam({ at: 0 });
  const { api } = apiOver({}, {}, { seam });
  await api.read();
  await finish(gate);
  const fresh = await api.read();
  assert.equal(fresh.checking, false, "fresh checks are answered from memory");
  const asked = await api.read({ check: true });
  await settle();
  assert.deepEqual([asked.checking, gate.runs], [true, 2]);
  await api.read({ check: true });
  await finish(gate);
  await settle();
  assert.equal(gate.runs, 3, "the run under way started before the second ask, so the checks run once more after it");
  await finish(gate);
  const idle = await api.read();
  assert.equal(idle.checking, false);
});

test("A11-270: checks that never finish are one failing row after the time limit, and the read answers at once all the while", async () => {
  const module = { doctorChecks: () => new Promise(() => undefined) } as unknown as PluginModule;
  const { api } = apiOver({}, {}, { seam: { load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), limitMs: 100 } });
  const unread = await api.read();
  assert.equal(unread.checkedAt, null);
  await api.check();
  await api.check();
  const answer = await api.read();
  assert.deepEqual(linearChecks(answer), [{ name: "plugin linear", ok: false, detail: "its checks did not finish within 0.1 seconds", fix: "run atomaut doctor to see them" }]);
  assert.notEqual(answer.checkedAt, null);
});

const SECRET_TOKEN = "lin_api_0a1b2c3d4e5fWRITEONLY";

/**
 * The page's API over a scratch home whose tracker block names its key file, with a linear plugin whose doctor check reads that file and, as a careless check might, quotes it in its row:
 * the store must scrub what the check says. Everything the board would log is kept in `logged`.
 */
function secretApi() {
  const home = temporaryDirectory("plugins-api-home-");
  const agentOrgHome = join(home, ".agent-org");
  const keyFile = join(agentOrgHome, "linear.key");
  const logged: string[] = [];
  const doctorChecks = () => {
    try {
      return [{ name: "tracker key", ok: false, detail: `Linear refused ${readFileSync(keyFile, "utf8").trim()}`, fix: "make a new key" }];
    } catch {
      return [{ name: "tracker key", ok: false, detail: "no key file", fix: "set the key" }];
    }
  };
  const module = { doctorChecks } as unknown as PluginModule;
  const { api, hostPath } = apiOver({ providers: { ...BLOCKS, tracker: { provider: "linear", enabled: true, key: { path: keyFile } } } }, {}, { seam: {
    load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), log: (line) => { logged.push(line); },
    secrets: { home, agentOrgHome, platform: "linux", security: async () => ({ status: 0, stdout: "", stderr: "" }) },
  } });
  return { api, hostPath, keyFile, logged };
}
/**
 * The page's API over a scratch host file that lists `plugins`, with Claude Code's install record holding `record` and the plugin's manifest `manifest`. An action that releases a plugin's
 * serve (disabling the exposure) is released by a stand-in, which notes it in `released`: no test reaches the machine's own `tailscale`.
 * @param host the tickets settings written to the scratch host file, over the default ones
 * @param claude the Claude Code install record, the plugin's manifest, and whether its command is on the path
 * @param parts the injected parts of the API and the options it starts with
 * @param parts.seam the injected parts of the API, over the stand-ins
 * @param parts.options whether the API starts warm, and the dependency epic it is given
 */
function apiOver(host: Record<string, unknown>, claude: ClaudeFacts, parts: ApiParts) {
  const { seam = {}, options = {} } = parts;
  const directory = temporaryDirectory("plugins-api-");
  const hostPath = join(directory, "host.json");
  const write = (over: Record<string, unknown>) => writeFileSync(hostPath, JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers: BLOCKS, ...over } }));
  write(host);
  const files: Record<string, string> = { [RECORD]: JSON.stringify(claude.record ?? { version: 2, plugins: {} }), ...(claude.manifest !== undefined && { [MANIFEST]: claude.manifest }) };
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers: BLOCKS, ...(options.dependencyEpic !== undefined && { dependencyEpic: options.dependencyEpic }) } });
  const released: string[] = [];
  const api = pluginsApi({ hostPath, settings, warm: options.warm, seam: {
    outgoing: async (plugin) => ({ machineName: null, release: () => { released.push(plugin.name); return { ok: true, detail: "" }; } }),
    load: async () => ({ loaded: [], unbuilt: [], refusals: [] }),
    messaging: { state: async () => ({ provider: null, why: "off" }) as const, checks: async () => [] },
    version: "v1.2.3",
    claude: { record: RECORD, read: (path) => { if (Object.hasOwn(files, path)) return files[path]; throw new Error(`ENOENT: ${path}`); }, exists: (path) => path === CACHE, onPath: () => claude.onPath ?? true, agentOrgVersion: () => "0.300.0" },
    ...seam,
  } });
  return { api, write, hostPath, files, released };
}

test("A11-445: a saved secret is stored where the plugin reads it, its check runs at once, and neither the answer nor a later read nor the log carries it", async () => {
  const { api, keyFile, logged } = secretApi();
  const body = { name: "linear", setting: "key.path", value: SECRET_TOKEN, base: "" };
  const stored = await api.secret(body);
  assert.equal(logged.length, 0, "HEY-570: storing starts no checks");
  const done = { ...stored, ...(await api.secretChecks(body)) };
  assert.equal(readFileSync(keyFile, "utf8"), `${SECRET_TOKEN}\n`);
  assert.equal(done.said, `stored key.path of linear in the file ${keyFile}`);
  assert.deepEqual(done.checks, [{ name: "tracker key", ok: false, detail: "Linear refused <redacted>", fix: "make a new key" }], "the plugin's own check ran on the stored key, and what it quoted is scrubbed");
  assert.ok(logged.some((line) => line.includes("Linear refused <redacted>")), "the failing row was said on the board's log, scrubbed");
  assert.ok(done.checkedAt !== null);
  const read = await api.read();
  for (const [what, text] of [["the answer", JSON.stringify(done)], ["a read after it", JSON.stringify(read)], ["the board's log", logged.join("\n")]]) {
    assert.equal(text.includes(SECRET_TOKEN), false, `${what} does not carry the secret`);
  }
});

test("A11-445: a refusal from storing is said without the secret, even when what refused it quoted it", async () => {
  const { api } = secretApi();
  await assert.rejects(api.secret({ name: "linear", setting: "key.path", value: "has space" }), /one line with no space/);
  const dependencies = { env: {}, readFile: () => "", execAsync: async () => ({ status: 44, stdout: "", stderr: "" }) } as unknown as PluginDependencies;
  const echoing = apiOver({}, {}, { seam: { deps: dependencies, secrets: { platform: "darwin", security: async (input) => ({ status: 1, stdout: "", stderr: `bad item ${input}` }) } } });
  const echoed = await echoing.api.read();
  const base = echoed.bases["host.json"];
  await assert.rejects(echoing.api.secret({ name: "linear", setting: "key.keychain", value: SECRET_TOKEN, base }), (error: Error) => {
    assert.match(error.message, /the macOS Keychain did not take it/);
    assert.equal(error.message.includes(SECRET_TOKEN), false);
    return true;
  });
});

test("HEY-8: the board's plugin checks are handed the dependency epic it started with, so the page does not report a set one as unset", async () => {
  const handed: unknown[] = [];
  const { api } = apiOver({}, {}, { seam: { load: async (_providers, _catalog, dependencies) => { handed.push(dependencies.dependencyEpic); return { loaded: [], unbuilt: [], refusals: [] }; } }, options: { dependencyEpic: "ENG-7" } });
  await api.read();
  assert.equal(handed[0], "ENG-7");
});

test("HEY-374: a listener that does not start is refused after the save", async () => {
  const { seam, gate } = gatedSeam({ at: 0 });
  const asked: string[] = [];
  const { api, hostPath } = apiOver({}, {}, { seam: { ...seam, switchListener: async (want) => { asked.push(want); return { ok: false, said: "no microphone" }; } } });
  const before = await api.read();
  await finish(gate);
  await assert.rejects(api.act({ action: "install", name: "voice", base: before.bases["host.json"] }), /the listener did not start: no microphone/);
  assert.deepEqual(asked, ["start"]);
  assert.match(readFileSync(hostPath, "utf8"), /"voice"/);
  await settle();
  assert.equal(gate.runs, 1, "HEY-570: the refusal started no checks");
});

test("HEY-399: a host file with a setting this version does not know is read as the board runs on it, with no refusal note", async () => {
  const { api, write } = apiOver({}, { record: USER_INSTALL, manifest: declared() }, {});
  write({ plugins: ["a11ign@m"], providers: { ...BLOCKS, codeHost: { ...BLOCKS.codeHost, newSetting: 1 } } });
  const answer = await api.read();
  assert.equal(answer.note, null);
  assert.deepEqual(answer.claude.plugins.map(({ entry }) => entry), ["a11ign@m"]);
});

const LATE_WORDS = "its checks did not finish within 0.05 seconds";
const FIRST_MISS = `plugin linear: ${LATE_WORDS}, so they are not read yet and run again in 60 seconds level=info`;
const STILL_LATE = `plugin linear fails: ${LATE_WORDS} (fix: run atomaut doctor to see them); it has failed for 11 minutes level=error`;
const pluginOf = (answer: Awaited<ReturnType<ReturnType<typeof pluginsApi>["read"]>>, name: string) => present(answer.concerns.flatMap(({ plugins }) => plugins).find((plugin) => plugin.name === name), "the named plugin in the answer");

/**
 * A page over a stand-in linear plugin whose next check does what `script.next` says, with a short time limit and its log kept.
 * @param rerunMs how long after a first miss the checks run again, when not the page's own
 */
function lateApi(rerunMs?: number) {
  const script: Script = { next: "miss", runs: 0, enabled: true };
  const doctorChecks = () => {
    script.runs += 1;
    if (script.next === "miss") return new Promise(() => undefined);
    if (script.next === "throw") throw new Error("no keychain");
    return [{ name: "token", ok: script.next === "pass", detail: script.next === "pass" ? "fine" : "no token", fix: null }];
  };
  const module = { doctorChecks } as unknown as PluginModule;
  const said: string[] = [];
  const clock = { at: 0 };
  const { api } = apiOver({}, {}, { seam: { now: () => clock.at, load: async () => ({ loaded: [], unbuilt: script.enabled ? [{ plugin: LINEAR, module }] : [], refusals: [] }), log: (line) => { said.push(line); }, limitMs: 50, ...(rerunMs !== undefined && { rerunMs }) } });
  const run = async (next: Script["next"]) => {
    script.next = next;
    await api.check();
    return api.read();
  };
  return { api, script, said, run, clock };
}

test("HEY-442: one miss is information, the plugin is not read yet rather than failing, and the checks run again by themselves", async () => {
  const { api, script, said, run } = lateApi(200);
  const answer = await run("miss");
  assert.deepEqual(said, [FIRST_MISS.replace("in 60 seconds", "in 0.2 seconds")]);
  const linear = pluginOf(answer, "linear");
  assert.deepEqual([linear.checks, linear.state, linear.unread, answer.attention], [[], "enabled", "Not read yet: its checks did not finish within 0.05 seconds. They run again within a minute.", 0]);
  script.next = "pass";
  await new Promise((done) => { setTimeout(done, 400); });
  assert.equal(script.runs, 2, "run again with no read and no ask");
  assert.equal(pluginOf(await api.read(), "linear").unread, null);
  assert.equal(said.length, 1);
});

test("HEY-442: two misses in a row are the failing row, and no run waits after it; HEY-448: the log says no more until they have been late ten minutes, which is one error", async () => {
  const { said, run, script, clock } = lateApi(150);
  await run("miss");
  const second = await run("miss");
  assert.deepEqual(said, [FIRST_MISS.replace("in 60 seconds", "in 0.15 seconds")]);
  assert.deepEqual([pluginOf(second, "linear").checks.map(({ detail }) => detail), pluginOf(second, "linear").unread, second.attention], [[LATE_WORDS], null, 1]);
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(script.runs, 2, "the first miss's run was taken away, and the second arms none");
  clock.at += 11 * 60_000;
  const third = await run("miss");
  await run("miss");
  assert.deepEqual(said.slice(1), [STILL_LATE]);
  await run("pass");
  assert.equal(said[2], `answers again after 11 minutes: plugin linear fails: ${LATE_WORDS} (fix: run atomaut doctor to see them) level=info`);
  assert.equal(third.attention, 1);
});

test("HEY-442: a miss between two passes starts the count again, so no miss is an error", async () => {
  const { said, run } = lateApi();
  for (const next of ["pass", "miss", "pass", "miss"] as const) await run(next);
  assert.deepEqual(said, [FIRST_MISS, FIRST_MISS]);
});

test("HEY-442: a fault is an error at the first run, and one said before a miss is not said again after it", async () => {
  const { said, run } = lateApi();
  const faulty = await run("fault");
  assert.deepEqual([said, faulty.attention], [["plugin linear: token fails: no token"], 1]);
  await run("miss");
  await run("fault");
  assert.deepEqual(said.slice(1), [FIRST_MISS]);
  await run("throw");
  assert.equal(said[2], "plugin linear: plugin linear fails: its checks could not run: no keychain (fix: update atomaut, or the plugin)");
});

test("HEY-442: after two misses, a fault that ended during them is said to pass", async () => {
  const { said, run } = lateApi();
  for (const next of ["fault", "miss", "miss", "pass"] as const) await run(next);
  assert.deepEqual(said.slice(1), [FIRST_MISS, "plugin linear: token passes now"]);
});

test("HEY-442: a plugin that is not asked leaves no count and no run waiting", async () => {
  const { api, said, run, script } = lateApi(100);
  await run("miss");
  script.enabled = false;
  await api.check();
  await new Promise((done) => { setTimeout(done, 250); });
  assert.equal(script.runs, 1);
  script.enabled = true;
  await run("miss");
  assert.equal(said.filter((line) => line.endsWith("level=info")).length, 2);
});

test("HEY-442: the messaging plugin late once is not read yet, and late twice is the failure the page shows", async () => {
  const said: string[] = [];
  const messaging = { state: async () => ({ provider: "telegram", enabled: true, settings: {} }) as const, checks: () => new Promise<never>(() => undefined) };
  const { api } = apiOver({}, {}, { seam: { messaging, limitMs: 50, log: (line) => { said.push(line); } } });
  await api.check();
  const first = await api.read();
  assert.deepEqual([pluginOf(first, "telegram").checks, pluginOf(first, "telegram").state, pluginOf(first, "telegram").unread?.startsWith("Not read yet"), first.attention], [[], "enabled", true, 0]);
  assert.deepEqual(said, [`the messaging plugin: ${LATE_WORDS}, so they are not read yet and run again in 60 seconds level=info`]);
  await api.check();
  const second = await api.read();
  assert.deepEqual([pluginOf(second, "telegram").checks.map(({ detail }) => detail), pluginOf(second, "telegram").unread, second.attention], [[LATE_WORDS], null, 1]);
  assert.equal(said.length, 1);
});

test("HEY-442: a saved secret whose check is late for the first time answers that the check is not read yet", async () => {
  const home = temporaryDirectory("plugins-api-home-");
  const module = { doctorChecks: () => new Promise(() => undefined) } as unknown as PluginModule;
  const { api } = apiOver({ providers: { ...BLOCKS, tracker: { provider: "linear", enabled: true, key: { path: join(home, "linear.key") } } } }, {}, { seam: {
    load: async () => ({ loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] }), log: () => undefined, limitMs: 50,
    secrets: { home, agentOrgHome: home, platform: "linux", security: async () => ({ status: 0, stdout: "", stderr: "" }) },
  } });
  const done = await api.secretChecks({ name: "linear", setting: "key.path", value: SECRET_TOKEN, base: "" });
  assert.deepEqual([done.checks, done.unread], [null, "linear's check is not read yet: it did not finish within 0.05 seconds, and runs again within a minute."]);
});

test("HEY-570: a secret whose checks could not run says so, and answers no rows of a run before it", async () => {
  let isBroken = false;
  const module = { doctorChecks: () => [{ name: "token", ok: true, detail: "the old key works", fix: null }] } as unknown as PluginModule;
  const { api } = apiOver({}, {}, { seam: { load: async () => {
    if (isBroken) throw new Error("a module did not load");
    return { loaded: [], unbuilt: [{ plugin: LINEAR, module }], refusals: [] };
  } } });
  await api.check();
  isBroken = true;
  const done = await api.secretChecks({ name: "linear", setting: "key.path", value: SECRET_TOKEN, base: "" });
  assert.deepEqual(done, { checks: null, checkedAt: null, unread: "linear's check could not run on the stored secret: read the plugins again to see why." });
});
