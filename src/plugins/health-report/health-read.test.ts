import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { PROVIDER_BLOCKS, providersOfText } from "../../ticket-mode/providers/providers.ts";
import type { CatalogPlugin } from "../manifest.types.ts";
import type { PluginDependencies } from "../manifest/dependencies.types.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";
import type { PluginModule } from "../manifest/module.types.ts";
import { defaultCatalog } from "../registry.ts";
import { checkEnabled, checkPlugins, loadPlugins, readPluginHealth } from "./health-read.ts";
import type { CheckRun, HealthSources } from "./health-read.types.ts";

const catalog = defaultCatalog();
const HOST = JSON.stringify({ tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } } } });
const later = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const NEVER = new Promise<readonly PluginCheck[]>(() => undefined);

/**
 * The health sources over the host above, with each named plugin loaded as a module whose checks are `checks`.
 * @param checks the doctor checks of each plugin, by its name
 * @param over the fields laid over the default sources
 */
function sourcesOf(checks: Record<string, CheckRun>, over: Partial<HealthSources> = {}): HealthSources {
  const unbuilt = Object.entries(checks).map(([name, doctorChecks]) => ({ plugin: present(catalog.plugins.find((plugin) => plugin.name === name), "the catalog plugin with the given name"), module: { doctorChecks } as unknown as PluginModule }));
  return { catalog, providers: providersOfText(HOST, catalog), blocks: PROVIDER_BLOCKS, deps: {} as PluginDependencies, load: async () => ({ loaded: [], unbuilt, refusals: [] }), version: "v1.2.3", ...over };
}

const checksOfPlugin = (health: Awaited<ReturnType<typeof readPluginHealth>>, name: string) => present(health.concerns.flatMap(({ plugins }) => plugins).find((plugin) => plugin.name === name), "the health entry of the named plugin").checks;
const row = (name: string): PluginCheck => ({ name, ok: true, detail: `${name} is fine`, fix: null });

const state = async () => ({ provider: "slack", enabled: true, settings: {} }) as const;
const switchedOff = async () => ({ provider: "slack", enabled: false, settings: {} }) as const;
const checkOf = async () => [];

/** Checks that take 300 ms, and the most of them that were running at one time. */
function countedChecks() {
  const counted = { running: 0, most: 0 };
  const slow = <T>(value: T) => async (): Promise<T> => {
    counted.running += 1;
    counted.most = Math.max(counted.most, counted.running);
    await later(300);
    counted.running -= 1;
    return value;
  };
  return { counted, slow };
}

test("A11-270: with a time limit (the board's page), the plugins' checks run together, so three that take 300 ms each are read in about 300 ms, not 900", async () => {
  const { counted, slow } = countedChecks();
  const sources = sourcesOf({ linear: slow([row("token")]), github: slow([row("app")]), tailscale: slow([row("serve")]) }, { limitMs: 10_000 });
  const health = await readPluginHealth(sources);
  assert.equal(counted.most, 3, "all three at once");
  assert.deepEqual(["linear", "github", "tailscale"].map((name) => checksOfPlugin(health, name).map(({ name: check }) => check)), [["token"], ["app"], ["serve"]]);
});

test("A11-270: a plugin whose checks never finish is one failing row of its own after the time limit, and the others are read as usual", async () => {
  const health = await readPluginHealth(sourcesOf({ linear: () => NEVER, github: () => [row("app")] }, { limitMs: 200 }));
  assert.deepEqual(checksOfPlugin(health, "linear"), [{ name: "plugin linear", ok: false, detail: "its checks did not finish within 0.2 seconds", fix: "run atomaut doctor to see them" }]);
  assert.deepEqual(checksOfPlugin(health, "github"), [row("app")]);
});

test("A11-163: a plugin whose checks throw is still the one failing row it was, beside the rows of the others", async () => {
  const health = await readPluginHealth(sourcesOf({ linear: () => { throw new Error("no keychain"); }, github: () => [row("app")] }));
  assert.deepEqual(checksOfPlugin(health, "linear"), [{ name: "plugin linear", ok: false, detail: "its checks could not run: no keychain", fix: "update atomaut, or the plugin" }]);
  assert.deepEqual(checksOfPlugin(health, "github"), [row("app")]);
});

test("A11-270: the messaging plugin's checks run within the time limit too, and checks that throw are still the messaging failure, not a row", async () => {
  const hung = await readPluginHealth(sourcesOf({}, { limitMs: 200, messaging: { state, checks: () => NEVER } }));
  assert.deepEqual(checksOfPlugin(hung, "slack"), [{ name: "plugin slack", ok: false, detail: "its checks did not finish within 0.2 seconds", fix: "run atomaut doctor to see them" }]);
  assert.equal(hung.messagingFailure, null);
  const thrown = await readPluginHealth(sourcesOf({}, { messaging: { state, checks: async () => { throw new Error("project.json is malformed"); } } }));
  assert.deepEqual(thrown.messagingFailure, { why: "project.json is malformed", fix: "fix the messaging key: the project's project.json (`atomaut messaging:check` says what is wrong with it), or on a ticket-only host the tickets.messaging key of its host file (the refusal names the key)" });
});

test("HEY-442: checks that do not finish are marked late, here and out of this process, and checks that finish or throw are not", async () => {
  const messaging = { state, checks: () => NEVER };
  const here = sourcesOf({ linear: () => NEVER, github: () => [row("app")], tailscale: () => { throw new Error("no tailscale"); } }, { limitMs: 100, messaging });
  const hereLoaded = await loadPlugins(here);
  const found = await checkPlugins(here, hereLoaded);
  assert.deepEqual(found.late, [{ name: "linear", row: "linear" }, { name: "messaging", row: "slack" }]);
  const child = await checkEnabled(sourcesOf({}, { limitMs: 100, messaging }), { checkOf: (plugin) => (plugin === "linear" ? NEVER : Promise.resolve([])), messagingOf: () => new Promise(() => undefined) });
  assert.deepEqual(child.late, [{ name: "linear", row: "linear" }, { name: "messaging", row: null }]);
  const none = await checkEnabled(sourcesOf({}, { limitMs: 100, messaging: { state: switchedOff, checks: () => NEVER } }), { checkOf, messagingOf: () => new Promise(() => undefined) });
  assert.deepEqual(none.late, [], "no messaging plugin is enabled, so there is none to read again");
});

test("A11-163: without a time limit (doctor), the checks run one after another and to the end, however long they take", async () => {
  let running = 0;
  let most = 0;
  const slow = (name: string) => async () => {
    running += 1;
    most = Math.max(most, running);
    await later(150);
    running -= 1;
    return [row(name)];
  };
  const health = await readPluginHealth(sourcesOf({ linear: slow("token"), github: slow("app"), tailscale: slow("serve") }));
  assert.equal(most, 1, "one plugin's checks at a time");
  assert.deepEqual(["linear", "github", "tailscale"].map((name) => checksOfPlugin(health, name).map(({ name: check }) => check)), [["token"], ["app"], ["serve"]]);
});

test("A11-270: the board's checks name the plugins from the host file and import none here: each enabled bundled plugin's checks run through checkOf, all at once", async () => {
  const asked: string[] = [];
  const sources = sourcesOf({}, { limitMs: 10_000, load: async () => { throw new Error("no plugin is loaded in this process"); } });
  const { counted, slow } = countedChecks();
  const checkOf = (plugin: string) => { asked.push(plugin); return slow([row(`${plugin} answers`)])(); };
  const { checks, messagingFailure } = await checkEnabled(sources, { checkOf, messagingOf: slow({ provider: "slack", checks: [row("paired")] }) });
  assert.equal(counted.most, 4, "the three plugins and messaging, all at once");
  assert.deepEqual(asked.toSorted(compareCodeUnits), ["github", "linear", "tailscale"], "the plugins the host file enables, and no other");
  assert.deepEqual([checks.linear, checks.slack, messagingFailure], [[row("linear answers")], [row("paired")], null], "the messaging plugin's checks under the provider the child read");
});

test("A11-270: out of this process, messaging checks that throw are the messaging failure, as they are here, and so are checks that do not finish in time", async () => {
  const sources = sourcesOf({}, { limitMs: 200 });
  const thrown = await checkEnabled(sources, { checkOf, messagingOf: async () => { throw new Error("project.json is malformed"); } });
  assert.deepEqual(thrown.messagingFailure, { why: "project.json is malformed", fix: "fix the messaging key: the project's project.json (`atomaut messaging:check` says what is wrong with it), or on a ticket-only host the tickets.messaging key of its host file (the refusal names the key)" });
  const hung = await checkEnabled(sources, { checkOf, messagingOf: () => new Promise(() => undefined) });
  assert.deepEqual(hung.messagingFailure, { why: "its checks did not finish within 0.2 seconds", fix: "run atomaut doctor to see them" });
  const none = await checkEnabled(sources, { checkOf, messagingOf: async () => ({ provider: null, checks: [] }) });
  assert.deepEqual([none.messagingFailure, Object.keys(none.checks).toSorted(compareCodeUnits)], [null, ["github", "linear", "tailscale"]], "a project with no messaging plugin has no messaging rows");
});

test("A11-270: why the board runs the checks out of its process: a synchronous check here can neither run beside another nor be cut by the limit", async () => {
  const busy = (name: string) => () => {
    const until = Date.now() + 200;
    while (Date.now() < until) {
      // what `spawnSync` does to this process while a program runs
    }
    return [row(name)];
  };
  const sources = sourcesOf({ linear: busy("token"), github: busy("app"), tailscale: busy("serve") }, { limitMs: 50 });
  const started = Date.now();
  const { checks } = await checkPlugins(sources, await loadPlugins(sources));
  assert.ok(Date.now() - started >= 600, "one after another, though asked all at once");
  assert.deepEqual(checks.linear, [row("token")], "the 50 ms limit did not cut a check that held the process for 200 ms");
});

const SECRET = "lin_api_0a1b2c3d4e5fSTORED";
const stored: PluginDependencies = { readFile: () => `${SECRET}\n`, execAsync: async () => ({ status: 36, stdout: "", stderr: "" }) } as unknown as PluginDependencies;
const quoting = (): readonly PluginCheck[] => [{ name: `token ${SECRET}`, ok: false, detail: `refused ${SECRET}`, fix: `replace ${SECRET}`, warning: true, repair: { item: "access", says: `store ${SECRET} again` } }];
const redacted = { name: "token <redacted>", ok: false, detail: "refused <redacted>", fix: "replace <redacted>", warning: true, repair: { item: "access", says: "store <redacted> again" } };

test("HEY-591: checkPlugins (doctor) and checkEnabled (the page) cut the stored secrets out of every word of a row, with and without a time limit", async () => {
  await Promise.all([undefined, 1000].map(async (limitMs) => {
    const sources = sourcesOf({ linear: quoting }, { deps: stored, platform: "linux", home: "/home/x", limitMs });
    const here = await checkPlugins(sources, await loadPlugins(sources));
    assert.deepEqual(here.checks.linear, [redacted]);
    const out = await checkEnabled(sources, { checkOf: async () => quoting(), messagingOf: async () => ({ provider: null, checks: [] }) });
    assert.deepEqual(out.checks.linear, [redacted]);
  }));
});

test("HEY-591: values being saved are cut out beside the stored ones, and a row with no fix keeps none", async () => {
  const sources = sourcesOf({ linear: () => [{ name: "token", ok: true, detail: "uses pending-value", fix: null }] }, { deps: stored, platform: "linux", alsoWithheld: () => ["pending-value"] });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.deepEqual(found.checks.linear, [{ name: "token", ok: true, detail: "uses <redacted>", fix: null }]);
});

test("HEY-591: a secret stored while the checks ran and one replaced meanwhile are both cut out", async () => {
  let held = "old-value";
  const dependencies = { readFile: () => held } as unknown as PluginDependencies;
  const sources = sourcesOf({ linear: () => { held = "new-value"; return [{ name: "token", ok: false, detail: "old-value new-value", fix: null }]; } }, { deps: dependencies, platform: "linux" });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.equal(found.checks.linear[0].detail, "<redacted> <redacted>");
});

test("HEY-591: when the Keychain gives no answer, that plugin's rows keep their name and ok and say their words are withheld", async () => {
  const sources = sourcesOf({ linear: quoting, github: () => [row("app")] }, { deps: stored, platform: "darwin", providers: providersOfText(HOST.replace('"provider":"linear"', '"provider":"linear","key":{"keychain":"my-linear"}'), catalog) });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.deepEqual(found.checks.linear, [{ name: "token <redacted>", ok: false, warning: true, repair: { item: "access", says: "the repair of token <redacted> (its words are withheld)" },
    detail: "its words are withheld: the Keychain service my-linear could not be read, so a secret in them could not be taken out", fix: "unlock the Keychain, then read the plugins again" }]);
  assert.deepEqual(found.checks.github, [row("app")]);
});

test("HEY-591: the messaging failure is cut of the stored secrets, and withheld when the messaging plugin's Keychain service is unknown", async () => {
  const messaging = { state: async () => ({ provider: "slack", enabled: true, settings: {} }) as const, checks: async (): Promise<never> => { throw new Error(`refused ${SECRET}`); } };
  const sources = sourcesOf({ linear: () => [] }, { deps: stored, platform: "linux", messaging });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.equal(found.messagingFailure?.why, "refused <redacted>");
  const slack = present(catalog.plugins.find(({ name }) => name === "slack"), "slack in the catalog");
  const locked = { ...slack, settings: { token: { key: "messaging.token", secret: "keychain", setCommand: "x {value|my-slack}" } } } as unknown as CatalogPlugin;
  const withKeychain = { ...catalog, plugins: [...catalog.plugins.filter(({ name }) => name !== "slack"), locked] };
  const unknown = sourcesOf({}, { catalog: withKeychain, deps: stored, platform: "darwin", messaging });
  const withheld = await checkPlugins(unknown, await loadPlugins(unknown));
  assert.match(withheld.messagingFailure?.why ?? "", /^its words are withheld: the Keychain service my-slack/);
});

test("HEY-591: why the loader refused a plugin is cut of the stored secrets, or withheld when the secret is unknown", async () => {
  const refusals = [{ plugin: "linear", concern: "tracker" as const, why: `it threw ${SECRET}`, final: true as const }];
  const load = async () => ({ loaded: [], unbuilt: [], refusals });
  const read = await loadPlugins(sourcesOf({}, { load, deps: stored, platform: "linux" }));
  assert.equal(read.load.refusals[0].why, "it threw <redacted>");
  const locked = await loadPlugins(sourcesOf({}, { load, deps: stored, platform: "darwin" }));
  assert.match(locked.load.refusals[0].why, /^its words are withheld: the Keychain service agent-org-linear/);
  const reads: string[] = [];
  const counted = { readFile: (path: string) => { reads.push(path); return SECRET; } } as unknown as PluginDependencies;
  await loadPlugins(sourcesOf({}, { load: async () => ({ loaded: [], unbuilt: [], refusals: [] }), deps: counted, platform: "linux" }));
  assert.deepEqual(reads, [], "nothing is read when the loader refused none");
});

const providersMoved = () => providersOfText(HOST.replace('"provider":"linear"', '"provider":"linear","key":{"path":"/now.key"}'), catalog);
/** A machine whose one readable file, at `path`, is the key the host file names now. */
function onlyNowKey(path: string): string {
  if (path === "/now.key") return "token-of-now";
  throw new Error("ENOENT");
}

test("HEY-591: a place the host file names only as it reads now is read too", async () => {
  const dependencies = { readFile: onlyNowKey } as unknown as PluginDependencies;
  const sources = sourcesOf({ linear: () => [{ name: "token", ok: false, detail: "token-of-now", fix: null }] }, { deps: dependencies, platform: "linux", providersNow: providersMoved });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.equal(found.checks.linear[0].detail, "<redacted>");
});

const movedAside = async () => ({ ok: true, line: "moved" });

test("HEY-591: a row whose words are withheld keeps its repair, so doctor --fix still runs it, and says it in words that are not the plugin's", async () => {
  const sources = sourcesOf({ linear: () => [{ name: "calls file", ok: false, detail: "unreadable", fix: "move it", repair: { says: `move ${SECRET} aside`, run: movedAside } }] }, { deps: stored, platform: "darwin" });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.deepEqual(found.checks.linear[0].repair, { says: "the repair of calls file (its words are withheld)", run: movedAside });
});

test("HEY-591: a withheld row with no repair is given none", async () => {
  const sources = sourcesOf({ linear: () => [{ name: "token", ok: false, detail: "refused", fix: null }] }, { deps: stored, platform: "darwin" });
  const found = await checkPlugins(sources, await loadPlugins(sources));
  assert.equal(Object.hasOwn(found.checks.linear[0], "repair"), false);
});
