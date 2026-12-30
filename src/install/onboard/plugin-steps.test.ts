import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { type LoadResult } from "../../plugins/activation/loader.ts";
import { runPlugin } from "../../plugins/management/cli.ts";
import { type OnboardStep } from "../../plugins/manifest.ts";
import { buildCatalog, defaultCatalog, type PackageFiles, pluginNamed } from "../../plugins/registry.ts";
import { onboard } from "../onboard.ts";
import { hostOf, KEY, onboardWorld, options, PEM, seedExposure } from "./onboard-world-fixture.ts";
import { pluginWorld, profileOf, seedProfile } from "./onboard-world-fixture/example-plugin.ts";

const STEPPED_ROOT = "/checkout";
const STEPPED_MANIFESTS: Readonly<Record<string, string>> = {
  [`${STEPPED_ROOT}/plugins/github/package.json`]: JSON.stringify({ agentOrg: { concern: "codeHost", contract: "1.1", description: "A code host.", entry: "index.ts" } }),
  [`${STEPPED_ROOT}/plugins/local/package.json`]: JSON.stringify({ agentOrg: { concern: "exposure", contract: "1.1", description: "Loopback.", entry: "index.ts",
    settings: Object.fromEntries(["port", "uiPort", "terminal"].map((name) => [name, { key: `tickets.providers.exposure.${name}`, file: "host.json", group: "Exposure", type: "text", absent: "unset", default: null, explanation: "e", breaks: "b", edit: { editable: false, why: "w" } }])) } }),
  [`${STEPPED_ROOT}/plugins/stepped/package.json`]: JSON.stringify({ agentOrg: { concern: "tracker", contract: "1.1", description: "A tracker that steps.", entry: "index.ts",
    settings: Object.fromEntries(["token", "mode"].map((name) => [name, { key: `tickets.providers.tracker.${name}`, file: "host.json", group: "Tracker", type: "text", absent: "unset", default: null, explanation: "e", breaks: "b", edit: { editable: false, why: "w" } }])) } }),
};
const STEPPED_FILES: PackageFiles = {
  directories: (path) => (path === `${STEPPED_ROOT}/plugins` ? ["github", "local", "stepped"] : []),
  text: (path) => (Object.hasOwn(STEPPED_MANIFESTS, path) ? STEPPED_MANIFESTS[path] : null),
  isFile: () => true,
};
const steppedCatalog = () => buildCatalog({ root: STEPPED_ROOT, files: STEPPED_FILES });
const plugged = (steps: readonly OnboardStep[]) => {
  const plugin = present(pluginNamed(steppedCatalog(), "stepped"), "the plugin named stepped in the catalog");
  const module = { create: (): unknown => ({}), doctorChecks: () => [], onboardSteps: steps };
  return { plugin, module, load: async (): Promise<LoadResult> => ({ loaded: [{ plugin, implementation: {}, module }], unbuilt: [], refusals: [] }) };
};
const seedHost = (home: string, tracker: Record<string, unknown>) => {
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { providers: { tracker: { provider: "stepped", ...tracker } } } }));
};

test("A11-159: onboard runs a plugin's steps in order, each given the settings the one before chose, prints what each says but the empty, and writes what they chose into the plugin's block", async () => {
  const seen: unknown[] = [];
  const steps: OnboardStep[] = [
    { name: "one", explain: "first", run: async (settings, dependencies_) => { seen.push(["one", settings, dependencies_.flags, dependencies_.answered, dependencies_.interactive]); return { ok: true, detail: "step one says this", settings: { token: "t1", mode: undefined } }; } },
    { name: "two", explain: "second", run: async (settings) => { seen.push(["two", settings]); return { ok: false, detail: "" }; } },
    { name: "three", explain: "third", run: async (settings) => ({ ok: true, detail: `step three saw token ${String(settings.token)}`, settings: { mode: "fast" } }) },
  ];
  const { load } = plugged(steps);
  const { deps: onboardDependencies, home, repo, printed } = onboardWorld({ catalog: steppedCatalog, loadPlugins: load });
  seedHost(home, { mode: "slow" });
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "flagged", start: false, verbose: true }), onboardDependencies);
  assert.deepEqual(seen, [
    ["one", { mode: "slow" }, { keychain: "flagged", keyFile: undefined }, false, false],
    ["two", { mode: "slow", token: "t1" }],
  ], "the block's own settings first, then the first step's; the tracker plugin is told the key flags; nobody answered the questions for it");
  assert.ok(printed.includes("step one says this") && printed.includes("step three saw token t1"));
  assert.equal(printed.indexOf("step one says this") + 1, printed.indexOf("step three saw token t1"), "the second step's empty detail is not printed between them");
  assert.ok(printed.includes("  ✗ A tracker that steps."), "the plugin that has no setup words is said by its description, and fails because a step did");
  assert.ok(printed.includes("    Run `atomaut doctor` to see what is missing."), "a failing step that said nothing leaves the fix doctor gives");
  assert.deepEqual(hostOf(home).tickets.providers.tracker, { provider: "stepped", enabled: true, mode: "fast", token: "t1" }, "a step replaces the setting it returns, and one it returns undefined for keeps the block's");
});

test("A11-159: a plugin whose create threw (a key not stored yet) still has its steps run, since the step is what stores it; any other refusal refuses onboard by name and writes nothing", async () => {
  const ran: string[] = [];
  const { plugin, module } = plugged([{ name: "store", explain: "e", run: async () => { ran.push("store"); return { ok: true, detail: "stored" }; } }]);
  const unbuilt = onboardWorld({ catalog: steppedCatalog, loadPlugins: async () => ({ loaded: [], unbuilt: [{ plugin, module }], refusals: [{ plugin: "stepped", concern: "tracker" as const, why: "no key" }] }) });
  seedHost(unbuilt.home, {});
  await onboard(options({ repos: [`netbox=${unbuilt.repo}`], start: false }), unbuilt.deps);
  assert.deepEqual(ran, ["store"]);
  const refused = onboardWorld({ catalog: steppedCatalog, loadPlugins: async () => ({ loaded: [], unbuilt: [], refusals: [{ plugin: "stepped", concern: "tracker" as const, why: "plugin stepped: index.ts must export create, doctorChecks and onboardSteps" }] }) });
  seedHost(refused.home, {});
  const before = readFileSync(join(refused.home, ".atomaut", "host.json"), "utf8");
  await assert.rejects(onboard(options({ repos: [`netbox=${refused.repo}`], start: false }), refused.deps), /the tracker plugin stepped was refused: plugin stepped: index\.ts must export create, doctorChecks and onboardSteps/);
  assert.equal(readFileSync(join(refused.home, ".atomaut", "host.json"), "utf8"), before, "the host file is as it was");
  assert.deepEqual(refused.started, []);
});

test("A11-159: a profile answers onboard's questions, so a plugin's steps are told so; without a profile they are not", async () => {
  const seen: boolean[] = [];
  const probe: OnboardStep = { name: "probe", explain: "e", run: async (_settings, stepDependencies) => { seen.push(stepDependencies.answered); return { ok: true, detail: "" }; } };
  const linear = present(pluginNamed(defaultCatalog(), "linear"), "the plugin named linear in the default catalog");
  const loadPlugins = async (): Promise<LoadResult> => ({ loaded: [{ plugin: linear, implementation: {}, module: { create: () => ({}), doctorChecks: () => [], onboardSteps: [probe] } }], unbuilt: [], refusals: [] });
  const flagged = onboardWorld({ loadPlugins });
  await onboard(options({ repos: [`netbox=${flagged.repo}`], keychain: "agent-org-linear", start: false }), flagged.deps);
  let home = "";
  const plugin = pluginWorld(() => home);
  const answers: string[] = [];
  const profiled = onboardWorld({ platform: "linux", interactive: true, loadPlugins }, answers, plugin.runOver);
  home = profiled.home;
  const pem = join(home, "example-reviewer.pem");
  writeFileSync(pem, PEM);
  answers.push(pem);
  seedProfile(home, profiled.repo);
  await onboard(options({ profile: "example-laptop", start: false }), profiled.deps);
  assert.deepEqual(seen, [false, true]);
});

const PLUGIN_STATE_LINES = /^(?:installed .* as the .*|.* is already the .*)$/;

test("A11-163 done-when: a fresh machine's onboard enables the Linear and GitHub plugins as blocks that `plugin list`, `disable` and `config` read, and says one line each before the plugin's steps", async () => {
  const base = onboardWorld({ platform: "linux" });
  const quiet = onboardWorld({ platform: "linux" });
  for (const home of [quiet.home, base.home]) {
    mkdirSync(join(home, ".atomaut"), { recursive: true });
    writeFileSync(join(home, ".atomaut", "linear.key"), `${KEY}\n`, { mode: 0o600 });
  }
  await onboard(options({ repos: [`netbox=${quiet.repo}`], keyFile: join(quiet.home, ".atomaut", "linear.key"), start: false }), quiet.deps);
  assert.deepEqual(quiet.printed.filter((line) => /installed .* as the/.test(line)), [], "the internal names are for --verbose");
  assert.deepEqual(quiet.printed.filter((line) => /^ {2}✓ (?:Linear connected|GitHub connected|Board served)/.test(line)),
    ["  ✓ Linear connected as the tracker", "  ✓ GitHub connected as the code host", "  ✓ Board served on this machine"], "each plugin is one line in setup words, after its steps ran");
  await onboard(options({ repos: [`netbox=${base.repo}`], keyFile: join(base.home, ".atomaut", "linear.key"), start: false, verbose: true }), base.deps);
  const providers = hostOf(base.home).tickets.providers;
  assert.deepEqual([providers.tracker.provider, providers.tracker.enabled, providers.codeHost.provider, providers.codeHost.enabled], ["linear", true, "github", true]);
  const lines = base.printed.filter((line) => PLUGIN_STATE_LINES.test(line));
  assert.deepEqual(lines, ["installed linear as the tracker", "installed github as the code host", "installed local as the exposure"]);
  assert.ok(base.printed.indexOf("installed linear as the tracker") < base.printed.indexOf("  ✓ Linear connected as the tracker"), "each comes before its own plugin's line");
  const hostPath = join(base.home, ".atomaut", "host.json");
  const said: string[] = [];
  const run = async (...argv: string[]) => ({ status: await runPlugin(argv, { hostPath, catalog: defaultCatalog(), log: (line) => { said.push(line); }, error: (line) => { said.push(line); } }), said: said.splice(0).join("\n") });
  const list = await run("list");
  assert.match(list.said, /tracker: linear \(from tickets\.providers\.tracker\)\n(?: {2}\S+ +available .*\n)* {2}linear +enabled/);
  assert.match(list.said, /code host: github \(from tickets\.providers\.codeHost\)\n {2}github +enabled/);
  const disable = await run("disable", "github");
  assert.equal(disable.status, 1);
  assert.equal(disable.said, "atomaut plugin: github is the only code host, and exactly one code host must be enabled: it cannot be disabled");
  const config = await run("config", "github");
  assert.equal(config.status, 0, "config reads an installed plugin");
});

test("A11-163: a profile's optional plugins other than none are installed and enabled too, each with its line; none has no line, and a block the host file already holds is said to be", async () => {
  const base = onboardWorld({ platform: "linux", interactive: false });
  mkdirSync(join(base.home, ".atomaut", "profiles"), { recursive: true });
  const profile = { ...profileOf({ name: "example-app", path: base.repo }), reviewer: { provider: "atomic" }, exposure: { provider: "tailscale" } };
  writeFileSync(join(base.home, ".atomaut", "profiles", "example-laptop.json"), JSON.stringify(profile));
  writeFileSync(join(base.home, ".atomaut", "host.json"), JSON.stringify({ tickets: { providers: { tracker: { provider: "linear", enabled: true } } } }));
  await onboard(options({ profile: "example-laptop", keyFile: join(base.home, ".atomaut", "linear.key"), start: false, verbose: true }), base.deps);
  assert.deepEqual(base.printed.filter((line) => PLUGIN_STATE_LINES.test(line)), ["linear is already the tracker", "installed github as the code host", "installed atomic as the reviewer", "installed tailscale as the exposure"]);
  const providers = hostOf(base.home).tickets.providers;
  assert.deepEqual([providers.publish, providers.reviewer.enabled, providers.exposure.enabled], [{ provider: "none" }, true, true], "none is left as it is");
});

test("A11-163: a host file that switched a plugin off keeps it off: onboard writes only the keys that are absent", async () => {
  const base = onboardWorld({ platform: "linux" });
  seedExposure(base.home, { provider: "tailscale", enabled: false });
  await onboard(options({ repos: [base.repo], keyFile: join(base.home, ".atomaut", "linear.key"), start: false }), base.deps);
  assert.equal(hostOf(base.home).tickets.providers.exposure.enabled, false);
});
