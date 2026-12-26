// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- an injected loader and stand-in plugin modules: no plugin is imported and no program runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROVIDER_BLOCKS, providersOfText } from "../ticket-mode/providers/providers.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { checkEnabled, checkPlugins, loadPlugins, readPluginHealth } from "./health-read.ts";
import type { CheckRun, HealthSources } from "./health-read.types.ts";
import type { PluginModule } from "./manifest.types.ts";
import type { PluginDependencies } from "./manifest.types.ts";
import type { PluginCheck } from "./manifest.types.ts";
import { defaultCatalog } from "./registry.ts";

const catalog = defaultCatalog();
const HOST = JSON.stringify({ tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } } } });
const later = <T>(ms: number, value: T) => new Promise<T>((done) => { setTimeout(() => done(value), ms); });
const NEVER = new Promise<readonly PluginCheck[]>(() => undefined);

/**
 * The health sources over the host above, with each named plugin loaded as a module whose checks are `checks`.
 * @param checks the doctor checks of each plugin, by its name
 * @param over the fields laid over the default sources
 */
function sourcesOf(checks: Record<string, CheckRun>, over: Partial<HealthSources> = {}): HealthSources {
  const unbuilt = Object.entries(checks).map(([name, doctorChecks]) => ({ plugin: catalog.plugins.find((plugin) => plugin.name === name)!, module: { doctorChecks } as unknown as PluginModule }));
  return { catalog, providers: providersOfText(HOST, catalog), blocks: PROVIDER_BLOCKS, deps: {} as PluginDependencies, load: async () => ({ loaded: [], unbuilt, refusals: [] }), version: "v1.2.3", ...over };
}

const checksOfPlugin = (health: Awaited<ReturnType<typeof readPluginHealth>>, name: string) => health.concerns.flatMap(({ plugins }) => plugins).find((plugin) => plugin.name === name)!.checks;
const row = (name: string): PluginCheck => ({ name, ok: true, detail: `${name} is fine`, fix: null });

const state = async () => ({ provider: "slack", enabled: true, settings: {} }) as const;
const switchedOff = async () => ({ provider: "slack", enabled: false, settings: {} }) as const;
const checkOf = async () => [];

test("A11-270: with a time limit (the board's page), the plugins' checks run together, so three that take 300 ms each are read in about 300 ms, not 900", async () => {
  const sources = sourcesOf({ linear: () => later(300, [row("token")]), github: () => later(300, [row("app")]), tailscale: () => later(300, [row("serve")]) }, { limitMs: 10_000 });
  const started = Date.now();
  const health = await readPluginHealth(sources);
  const took = Date.now() - started;
  assert.ok(took < 600, `took ${took} ms`);
  assert.deepEqual(["linear", "github", "tailscale"].map((name) => checksOfPlugin(health, name).map(({ name: check }) => check)), [["token"], ["app"], ["serve"]]);
});

test("A11-270: a plugin whose checks never finish is one failing row of its own after the time limit, and the others are read as usual", async () => {
  const started = Date.now();
  const health = await readPluginHealth(sourcesOf({ linear: () => NEVER, github: () => [row("app")] }, { limitMs: 200 }));
  assert.ok(Date.now() - started < 1000, "the hung check does not hold the read");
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
    await later(150, null);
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
  const started = Date.now();
  const checkOf = (plugin: string) => { asked.push(plugin); return later(300, [row(`${plugin} answers`)]); };
  const { checks, messagingFailure } = await checkEnabled(sources, { checkOf, messagingOf: () => later(300, { provider: "slack", checks: [row("paired")] }) });
  assert.ok(Date.now() - started < 600, "together, not one after another");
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
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty loop gives its reason (no-empty)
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
