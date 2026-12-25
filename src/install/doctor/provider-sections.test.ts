/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, dependencies, execOf, assertRow, hostWithProviders, linesOf } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import { pluginHealthOf } from "./provider-sections.ts";
import assert from "node:assert/strict";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import type { CatalogPlugin, Catalog } from "../../plugins/manifest.ts";
import type { DoctorDeps as DoctorDependencies } from "./doctor-dependencies.types.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

test("A11-144: a provider row fails when a check it summarises fails, with that check's fix", async () => {
  const terminalDown = await checksOf({ healthy: async () => false });
  assert.equal(terminalDown["tracker (linear)"].ok, true);
  assert.equal(terminalDown["exposure (local)"].ok, false);
  assert.equal(terminalDown["exposure (local)"].fix, terminalDown["terminal answering"].fix);
});

test("doctor tells a key it cannot read, and names the keychain command to store it", async () => {
  const checks = await checksOf({ exec: execOf({ key: null }) });
  assert.equal(checks["tracker key"].fix, "security add-generic-password -a \"$USER\" -s agent-org-linear -w");
});

test("A11-159: a key the plugin cannot read is one failing row with the key's own fix, the tracker's row says the same, and no second row repeats it as a plugin refusal", async () => {
  const checks = await checksOf({ exec: execOf({ key: null }) });
  assert.equal(checks["plugin linear"], undefined, "the plugin's own check says why create threw");
  assert.equal(checks["tracker key"].fix, "security add-generic-password -a \"$USER\" -s agent-org-linear -w");
  assert.equal(checks["tracker (linear)"].ok, false);
  assert.equal(checks["tracker (linear)"].fix, checks["tracker key"].fix);
  assert.equal(checks["linear mcp"].ok, true, "the MCP is still checked");
});

test("A11-159: a plugin whose create threw for a reason its own checks do not find is still a failing row, naming it", async () => {
  const catalog = fakeAgentOrgPlugins().catalog();
  const linear = catalog.plugins.find(({ name }) => name === "linear")!;
  const module = { create: () => ({}), doctorChecks: () => [{ name: "tracker key", ok: true, detail: "readable", fix: null }], onboardSteps: [] };
  const plugins = fakeAgentOrgPlugins({ load: async () => ({ loaded: [], unbuilt: [{ plugin: linear, module }], refusals: [{ plugin: "linear", concern: "tracker" as const, why: "create broke" }] }) });
  const checks = await checksOf({ agentOrgPlugins: plugins });
  assertRow(checks, "plugin linear", { ok: false, detail: "create broke" });
  assert.equal(checks["tracker key"].ok, true);
  assert.equal(checks["tracker (linear)"].ok, false);
});

test("doctor fails a key file other users can read, and names the chmod", async () => {
  const host = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { linearKey: { path: "/home/me/.atomaut/linear.key" } } });
  const checks = await checksOf({ readFile: () => host, mode: () => 0o644 });
  assert.equal(checks["tracker key"].ok, false);
  assert.equal(checks["tracker key"].fix, "chmod 600 /home/me/.atomaut/linear.key");
});

test("doctor checks claude mcp list shows linear connected", async () => {
  const linearMcpChecks = await checksOf();
  assert.equal(linearMcpChecks["linear mcp"].ok, true);
  const bookctxMcpChecks = await checksOf({ exec: execOf({ mcp: "bookctx: http://x - ✔ Connected\n" }) });
  const absent = bookctxMcpChecks["linear mcp"];
  assert.equal(absent.ok, false);
  assert.match(absent.fix ?? "", /atomaut onboard/);
  const failingMcpChecks = await checksOf({ exec: execOf({ mcp: "linear: https://mcp.linear.app/mcp (HTTP) - ✘ Failed to connect\n" }) });
  const failing = failingMcpChecks["linear mcp"];
  assert.equal(failing.ok, false);
  const nullMcpChecks = await checksOf({ exec: execOf({ mcp: null }) });
  assert.equal(nullMcpChecks["linear mcp"].ok, false);
});

const PUBLISH = { provider: "slack", run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] };

/**
 * The catalog a test reads: this checkout's plugins and the fakes, with `plugins` in place of the one of the same name.
 * @param plugins the plugins that replace the catalog's ones of the same name
 * @param refusals the registry's refusals the catalog carries
 */
function catalogWith(plugins: readonly CatalogPlugin[], refusals: Catalog["refusals"] = []): Catalog {
  const base = fakeAgentOrgPlugins().catalog();
  return { plugins: [...base.plugins.filter(({ name }) => plugins.every((plugin) => plugin.name !== name)), ...plugins], refusals };
}

const fakeOf = (name: string, over: Partial<CatalogPlugin> = {}): CatalogPlugin => ({ ...(fakeAgentOrgPlugins().catalog().plugins.find((plugin) => plugin.name === name) as CatalogPlugin), ...over });

test("the publisher row says when the machine publishes before review, and says nothing of `when` at the default", async () => {
  const before = await checksOf({ readFile: () => hostWithProviders({ publish: { ...PUBLISH, when: "awaiting-review" } }) });
  assertRow(before, "publisher (slack)", { ok: true, detail: "from tickets.providers.publish, publishing a run once it awaits only its review (when: awaiting-review), and its checks pass" });
  const ready = await checksOf({ readFile: () => hostWithProviders({ publish: { ...PUBLISH, when: "ready-to-merge" } }) });
  assertRow(ready, "publisher (slack)", { ok: true, detail: "from tickets.providers.publish, and its checks pass" });
});

test("A11-158: a disabled publisher is named as disabled, says what the board does without it, and is not a failure", async () => {
  const disabled = await checksOf({ readFile: () => hostWithProviders({ publish: { ...PUBLISH, enabled: false } }) });
  assert.equal(disabled["publisher (slack, disabled)"].ok, true);
  assert.equal(disabled["publisher (slack, disabled)"].detail, "disabled: publishes nothing");
  assert.equal(disabled["publisher (slack)"], undefined, "the enabled row is not also there");
  const enabled = await checksOf({ readFile: () => hostWithProviders({ publish: PUBLISH }) });
  assert.equal(enabled["publisher (slack)"].ok, true);
  assert.equal(enabled["publisher (slack)"].detail, "from tickets.providers.publish, and its checks pass");
});

test("A11-158: a plugin that implements a contract major atomaut does not read fails its own row, naming it and the fix, when no block enables it", async () => {
  const unread = fakeOf("fake-tracker", { contract: "2.0", where: "bundled", dir: "/checkout/plugins/far-future" });
  const checks = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ catalog: () => catalogWith([unread]) }) });
  assertRow(checks, "plugin fake-tracker", { ok: false, detail: "plugin fake-tracker implements tracker contract 2.0; this atomaut reads tracker 1.x: update atomaut, or use a plugin of a major it reads", fix: /update atomaut/ });
  assertRow(checks, "tracker (linear)", { ok: true });
});

test("A11-158: a block that enables a plugin of an unread contract major fails the host file row with the same refusal, so nothing starts", async () => {
  const unread = fakeOf("fake-tracker", { contract: "2.0" });
  const checks = await checksOf({ readFile: () => hostWithProviders({ tracker: { provider: "fake-tracker" } }), agentOrgPlugins: fakeAgentOrgPlugins({ catalog: () => catalogWith([unread]) }) });
  assert.equal(checks["host file"].ok, false);
  assert.match(checks["host file"].detail, /`tickets\.providers\.tracker\.provider` in the host file is refused: plugin fake-tracker implements tracker contract 2\.0; this atomaut reads tracker 1\.x: update atomaut, or use a plugin of a major it reads/);
  assert.equal(checks["plugin fake-tracker"], undefined, "an enabled plugin's refusal is the host row's, not a second row");
});

test("A11-158: a package the registry refused is a failed row naming it", async () => {
  const refusals = [{ plugin: "linear-tools", why: "plugin linear-tools: package.json declares dependencies (left-pad), which a host's install does not install" }];
  const checks = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ catalog: () => catalogWith([], refusals) }) });
  assert.equal(checks["plugin linear-tools"].ok, false);
  assert.equal(checks["plugin linear-tools"].detail, refusals[0].why);
});

test("A11-158: the doctor checks of an enabled bundled plugin are rows, and a failing one fails its provider's row with its own fix", async () => {
  const bundled = fakeOf("fake-tracker", { where: "bundled", dir: "/checkout/plugins/fake-tracker", entry: "index.ts" });
  const { createFakeTracker } = await import("../../plugins/fakes/tracker.ts");
  const tracker = createFakeTracker();
  const module = { create: () => tracker, doctorChecks: () => [{ name: "fake tracker key", ok: false, detail: "no key at /k/fake", fix: "write the key to /k/fake" }], onboardSteps: [] };
  const seen: string[] = [];
  const plugins = fakeAgentOrgPlugins({
    catalog: () => catalogWith([bundled]),
    load: async (providers) => { seen.push(providers.blocks.tracker.provider); return { loaded: [{ plugin: bundled, implementation: tracker, module }], unbuilt: [], refusals: [] }; },
  });
  const checks = await checksOf({ readFile: () => hostWithProviders({ tracker: { provider: "fake-tracker" } }), agentOrgPlugins: plugins });
  assert.deepEqual(seen, ["fake-tracker"]);
  assertRow(checks, "fake tracker key", { ok: false });
  assertRow(checks, "tracker (fake-tracker)", { ok: false, detail: /no key at \/k\/fake/, fix: "write the key to /k/fake" });
});

test("A11-158: a plugin the loader refuses fails its provider's row, naming the plugin", async () => {
  const bundled = fakeOf("fake-tracker", { where: "bundled", dir: "/checkout/plugins/fake-tracker", entry: "index.ts" });
  const plugins = fakeAgentOrgPlugins({ catalog: () => catalogWith([bundled]), load: async () => ({ loaded: [], unbuilt: [], refusals: [{ plugin: "fake-tracker", concern: "tracker" as const, why: "plugin fake-tracker: index.ts must export create, doctorChecks and onboardSteps" }] }) });
  const checks = await checksOf({ readFile: () => hostWithProviders({ tracker: { provider: "fake-tracker" } }), agentOrgPlugins: plugins });
  assert.equal(checks["plugin fake-tracker"].ok, false);
  assert.equal(checks["tracker (fake-tracker)"].ok, false);
});

test("A11-163: doctor prints a section per atomaut plugin in concern order, each headed by the concern, the plugin, its state and contract and where its code lives, with the plugin's checks beneath", async () => {
  const checks = await diagnose(dependencies());
  const lines = linesOf(checks);
  const headers = lines.filter((line) => /^[a-z][a-z ]*: /.test(line) && !/^(?:ok|FAIL) /.test(line));
  assert.deepEqual(headers, [
    "tracker: linear (enabled, contract 1.16, plugins/linear)",
    "code host: github (enabled, contract 5.5, plugins/github)",
    "publisher: none",
    "reviewer: none",
    "exposure: local (enabled, contract 1.1, plugins/local)",
    "messaging: none",
  ]);
  const tracker = lines.indexOf("tracker: linear (enabled, contract 1.16, plugins/linear)");
  assert.match(lines[tracker + 1], /^ {2}ok {4}tracker key: /, "the plugin's own checks are indented beneath its header");
  assert.match(lines[tracker + 2], /^ {2}ok {4}linear mcp: /);
  assert.match(lines[tracker + 3], /^ {2}ok {4}linear calls: /, "A11-359: the board's calls to Linear are the plugin's third row");
  assert.match(lines[tracker + 4], /^ {2}ok {4}tracker states: no planned or working state is set, so none is checked$/, "HEY-8: the team's states are the fourth");
  assert.match(lines[tracker + 5], /^ {2}ok {4}ticket label: Ticket mode, which team FAKE has$/, "A11-500: the label `file_ticket` files with is the fifth");
  assert.match(lines[tracker + 6], /^ {2}ok {4}dependency epic: FAKE-1, which the tracker has$/, "HEY-8: the epic of the board's own tickets is the sixth");
  assert.match(lines[tracker + 7], /^ {2}ok {4}tracker \(linear\): /, "and the concern's row that summarises them closes the section");
  assert.match(lines[tracker - 1], /^ok {4}terminal answering: /, "the machine's checks stand outside the sections, before them");
  const firstSectioned = checks.findIndex(({ section }) => section !== undefined);
  for (const name of ["instance service", "instance answering", "ui service", "ui answering", "terminal service", "terminal answering"]) {
    assert.ok(checks.findIndex((check) => check.name === name) < firstSectioned, `${name} comes before every plugin's rows`);
  }
  assert.deepEqual(lines.filter((line) => /^ok {4}(?:tracker key|tracker \(linear\))/.test(line)), [], "no plugin row is left outside its section");
});

test("A11-163: a disabled plugin's section says what the board does without it, and a concern with none says none", async () => {
  const host = hostWithProviders({ publish: { ...PUBLISH, enabled: false } });
  const lines = linesOf(await diagnose(dependencies({ readFile: () => host })));
  const at = lines.indexOf("publisher: slack (disabled, contract 1.1, plugins/slack)");
  assert.notEqual(at, -1);
  assert.equal(lines[at + 1], "  ok    publisher (slack, disabled): disabled: publishes nothing");
  assert.ok(lines.includes("reviewer: none"));
  assert.ok(lines.includes("  ok    reviewer (none): no block: the default, none, which starts no reviewer, applies"));
});

test("A11-163: a plugin that failed to load is a FAIL row in its own section with the reason and the fix, the other sections are as they were, and the exit status is the same as it was", async () => {
  const bundled = fakeOf("fake-tracker", { where: "bundled", dir: "/checkout/plugins/fake-tracker", entry: "index.ts" });
  const refusal = { plugin: "fake-tracker", concern: "tracker" as const, why: "plugin fake-tracker: index.ts must export create, doctorChecks and onboardSteps" };
  const plugins = fakeAgentOrgPlugins({ catalog: () => catalogWith([bundled]), load: async () => ({ loaded: [], unbuilt: [], refusals: [refusal] }) });
  const checks = await diagnose(dependencies({ readFile: () => hostWithProviders({ tracker: { provider: "fake-tracker" } }), agentOrgPlugins: plugins }));
  const lines = linesOf(checks);
  const at = lines.indexOf("tracker: fake-tracker (failed, contract 1.16, plugins/fake-tracker)");
  assert.notEqual(at, -1, `the header says failed: ${lines.filter((line) => line.startsWith("tracker")).join(" / ")}`);
  assert.equal(lines[at + 1], `  FAIL  plugin fake-tracker: ${refusal.why}`);
  assert.equal(lines[at + 2], "        fix: update atomaut, or the plugin");
  assert.match(lines[at + 3], /^ {2}FAIL {2}tracker \(fake-tracker\): /, "the concern's row fails with it");
  assert.ok(lines.includes("code host: github (enabled, contract 5.5, plugins/github)"), "the code host's section is untouched");
  assert.equal(checks.every((check) => check.ok), false, "a failing plugin fails the run");
  const allChecks = await diagnose(dependencies());
  assert.equal(allChecks.every((check) => check.ok), true, "and a working install is still green");
});

test("A11-163: what the registry refused, and a plugin that implements a major this release does not read, are failed sections too", async () => {
  const unread = fakeOf("fake-tracker", { contract: "2.0", where: "bundled", dir: "/checkout/plugins/far-future" });
  const refusals = [{ plugin: "linear-tools", why: "plugin linear-tools: package.json declares dependencies (left-pad), which a host's install does not install" }];
  const plugins = fakeAgentOrgPlugins({ catalog: () => catalogWith([unread], refusals) });
  const lines = linesOf(await diagnose(dependencies({ agentOrgPlugins: plugins })));
  const unreadAt = lines.indexOf("tracker: fake-tracker (failed, contract 2.0, plugins/far-future)");
  assert.notEqual(unreadAt, -1);
  assert.match(lines[unreadAt + 1], /^ {2}FAIL {2}plugin fake-tracker: plugin fake-tracker implements tracker contract 2\.0/);
  const refusedAt = lines.indexOf("refused by the registry");
  assert.equal(lines[refusedAt + 1], `  FAIL  plugin linear-tools: ${refusals[0].why}`);
  assert.equal(lines[refusedAt + 2], "        fix: fix the plugin's package.json, or remove the plugin");
});

test("A11-163: a concern no plugin runs keeps its row when another plugin of it failed to load", async () => {
  const unread = fakeOf("fake-reviewer", { contract: "9.0", where: "bundled", dir: "/checkout/plugins/far-future" });
  const checks = await checksOf({ agentOrgPlugins: fakeAgentOrgPlugins({ catalog: () => catalogWith([unread]) }) });
  assertRow(checks, "plugin fake-reviewer", { ok: false });
  assertRow(checks, "reviewer (none)", { ok: true });
});

test("the plugins' account says the release the doctor was given, not the one read off this install", async () => {
  const { version } = await pluginHealthOf(null, dependencies({ toolVersion: () => "v98.7.6" }), { kind: "no-project" });
  assert.equal(version, "v98.7.6");
});
