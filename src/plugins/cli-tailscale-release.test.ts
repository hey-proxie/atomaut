import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { loadOutgoing } from "./cli.ts";
import type { Outgoing } from "./cli.types.ts";
import { HOST, scratch, settingsOf, statusOf } from "./cli-fixture.ts";
import type { Left, OutgoingFactory } from "./cli-fixture.types.ts";
import type { BuiltWith, ReleaseOutcome } from "./cli-tailscale-release.types.ts";
import type { CatalogPlugin, PluginSettings, StepResult } from "./manifest.types.ts";
import { buildCatalog } from "./registry.ts";

/** Switching to `local` from a host whose terminal is `terminal` leaves `expected` as the exposure's terminal. */
async function assertTerminalAfterSwitch(terminal: string, expected: string | undefined): Promise<void> {
  const host = scratch(SWITCHED.replace(TERMINAL_ON_TAILNET, () => terminal), undefined, leavingTailscale([]));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.terminal, expected, terminal);
}

/** `command` on the enabled tailscale releases it while the host file is as it was, and says so. */
async function assertReleasedFirst(command: string): Promise<void> {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run(command, "tailscale");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(released, [SWITCHED], `${command}: released before the file changed`);
  assert.match(result.out, /took this board's tailscale serve entries off the tailnet/);
}

const TAILNET = "agents.tail1234.ts.net";
const TERMINAL_ON_TAILNET = `https://${TAILNET}:9444/?ws={workspace}&pane={pane}&view=terminal`;
const RELEASED = "took this board's tailscale serve entries off the tailnet: ui (port 9500), terminal (port 9501)";
const SWITCHED = `{
  "clones": { "app": "/tmp/app" },
  "tickets": {
    "providers": {
      "exposure": { "provider": "tailscale", "port": 5000, "uiPort": 5001, "terminal": "${TERMINAL_ON_TAILNET}", "tailnetPorts": { "ui": 9500, "terminal": 9501 } }
    }
  }
}
`;

/**
 * The plugin a command leaves, as the CLI loads it: it answers `machineName`, records the host file as it was when it was released, and releases as `outcome` says.
 * @param seen the host file's text at each release, in order
 * @param options what the plugin answers and does on release
 * @param options.machineName the name the plugin answers, or null for none
 * @param options.outcome the answer the release gives
 */
function leavingTailscale(seen: string[], { machineName = TAILNET as string | null, outcome = { ok: true, detail: RELEASED } as ReleaseOutcome } = {}) {
  return (hostPath: string, left: Left[]) => async (plugin: CatalogPlugin, settings: PluginSettings): Promise<Outgoing> => {
    left.push({ plugin: plugin.name, settings, hostBefore: readFileSync(hostPath, "utf8") });
    return { machineName, release: () => { seen.push(readFileSync(hostPath, "utf8")); return outcome; } };
  };
}

test("A11-162: `enable local` on a host whose exposure is tailscale switches the block, keeps the settings both declare, drops tailnetPorts and the tailnet's own terminal, and says so", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true, port: 5000, uiPort: 5001 });
  assert.match(result.out, /switched the exposure from tailscale to local, keeping port, uiPort, terminal and dropping tailnetPorts, which local does not declare/);
  assert.match(result.out, /dropped tickets\.providers\.exposure\.terminal, which named tailscale's own address \(https:\/\/agents\.tail1234\.ts\.net:9444\//);
  assert.match(result.out, /took this board's tailscale serve entries off the tailnet/);
  assert.match(result.out, /in force after the instance, the page and the terminal restart: run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`\./, "the line names the terminal, which A11-158's line left out");
  assert.deepEqual(released, [SWITCHED], "tailscale was released while it was still the enabled exposure: the host file was not yet written");
  assert.deepEqual(host.left.map(({ plugin, settings }) => [plugin, settings]), [["tailscale", { port: 5000, uiPort: 5001, terminal: TERMINAL_ON_TAILNET, tailnetPorts: { ui: 9500, terminal: 9501 } }]],
    "it was given the settings the block held that it declares");
  assert.equal(settingsOf(host.text()).port, 5000);
});

test("A11-162: a terminal on this machine's loopback, or on another machine, survives a switch: only the outgoing plugin's own address is dropped", async () => {
  for (const [terminal, kept] of [["http://127.0.0.1:7318/?ws={workspace}&pane={pane}", true], ["https://elsewhere.example:9444/?ws={workspace}&pane={pane}", true], [TERMINAL_ON_TAILNET, false]] as const) {
    await assertTerminalAfterSwitch(terminal, kept ? terminal : undefined);
  }
});

test("A11-162: a terminal is kept when the outgoing plugin has no name to compare it with", async () => {
  const host = scratch(SWITCHED, undefined, leavingTailscale([], { machineName: null }));
  assert.equal(await statusOf(host.run("enable", "local")), 0);
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.terminal, TERMINAL_ON_TAILNET, "nothing proves it is the outgoing plugin's, so nothing is dropped");
});

test("A11-162: a release that cannot refuses the switch by name, and nothing is written: the host file and the machine agree", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released, { outcome: { ok: false, detail: "cannot take the ui entry on tailnet port 9500 off: Tailscale is not Running on this machine (BackendState Stopped): run `sudo tailscale up`" } }));
  const result = await host.run("enable", "local");
  assert.deepEqual([result.status, host.text() === SWITCHED, host.backup(), released.length], [1, true, null, 1], "refused, the file as it was, no backup, and the release asked once");
  assert.match(result.err, /^atomaut plugin: tailscale could not be released, so nothing was changed: cannot take the ui entry on tailnet port 9500 off: Tailscale is not Running/);
});

test("A11-162: disable and uninstall of the enabled tailscale release it first, and enabling it back after a disable releases nothing", async () => {
  for (const command of ["disable", "uninstall"]) await assertReleasedFirst(command);
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  await host.run("disable", "tailscale");
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.enabled, false);
  released.length = 0;
  host.left.length = 0;
  const again = await host.run("enable", "tailscale");
  assert.equal(again.status, 0, again.err);
  assert.deepEqual([released, host.left], [[], []], "enabling a plugin leaves none");
});

test("A11-162: switching away from a tailscale that is already disabled releases nothing, since it released when it was disabled", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED.replace('"provider": "tailscale",', '"provider": "tailscale", "enabled": false,'), undefined, leavingTailscale(released));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual([released, host.left], [[], []]);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true, port: 5000, uiPort: 5001, terminal: TERMINAL_ON_TAILNET }, "and with no machine name to compare, the terminal stays");
});

test("A11-162: install --replace releases the plugin it replaces, as the switch does", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run("install", "local", "--replace");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(released, [SWITCHED]);
  assert.deepEqual(JSON.parse(host.text()).tickets.providers.exposure, { provider: "local", enabled: true }, "install --replace keeps its meaning: the replaced plugin's settings go");
});

test("A11-162: enabling a plugin of a concern whose block names none is still refused as not installed: the switch is for a block that names another plugin", async () => {
  const host = scratch(HOST.replace(/,\n\s+"exposure": \{ "provider": "tailscale", "port": 5000 \}/, ""));
  assert.doesNotMatch(host.text(), /"exposure"/);
  const result = await host.run("enable", "tailscale");
  assert.equal(result.status, 1);
  assert.equal(result.err, "atomaut plugin: tailscale is not installed: run `atomaut plugin install tailscale --replace`");
});

test("A11-162: the plugin a command leaves is loaded from its entry module, asked its name, and a release that throws is a refusal with its words, not a crash", async () => {
  const catalog = buildCatalog();
  const tailscale = present(catalog.plugins.find(({ name }) => name === "tailscale"), "the tailscale plugin of the catalog");
  const urls: string[] = [];
  const throwing = async (url: string) => { urls.push(url); return { create: () => ({ machineName: async () => TAILNET }), doctorChecks: () => [], onboardSteps: [], release: () => { throw new Error("tickets.providers.exposure.tailnetPorts ui and terminal must be different ports"); } }; };
  const outgoing = await loadOutgoing(tailscale, { tailnetPorts: { ui: 1, terminal: 1 } }, { stateDir: "/srv/state", importModule: throwing });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /\/plugins\/tailscale\/index\.ts$/);
  assert.equal(outgoing.machineName, TAILNET);
  assert.deepEqual(outgoing.release(), { ok: false, detail: "tickets.providers.exposure.tailnetPorts ui and terminal must be different ports" });
  const quiet = await loadOutgoing(tailscale, {}, { stateDir: "/srv/state", importModule: async () => ({ create: () => ({}), doctorChecks: () => [], onboardSteps: [] }) });
  assert.deepEqual([quiet.machineName, quiet.release()], [null, { ok: true, detail: "" }], "a plugin with no release has nothing to release, and one that cannot be built has no name");
  const fake = await loadOutgoing(present(catalog.plugins.find(({ name }) => name === "fake-publisher"), "the fake-publisher plugin of the catalog"), {}, { stateDir: "/srv/state", importModule: async () => { throw new Error("a fake's code is not imported"); } });
  assert.deepEqual([fake.machineName, fake.release()], [null, { ok: true, detail: "" }]);
});

test("A11-162: a write that the dangerous-key rule will refuse is refused BEFORE the plugin is released, so the board is not taken off the tailnet by a change that is not written", async () => {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const refused = await host.run("install", "local", "--replace", "--set", "port=6100");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.providers\.exposure\.port is dangerous and needs a second confirmation.*Run it again with --confirm/);
  assert.deepEqual([released, host.text()], [[], SWITCHED], "nothing was released and nothing was written");
  const confirmed = await host.run("install", "local", "--replace", "--set", "port=6100", "--confirm");
  assert.equal(confirmed.status, 0, confirmed.err);
  assert.deepEqual(released, [SWITCHED]);
});

test("A11-162: a plugin with nothing to release is not built to be left: a messaging plugin does not read its secret files to be disabled", async () => {
  const telegram = present(buildCatalog().plugins.find(({ name }) => name === "telegram"), "the telegram plugin of the built catalog");
  const outgoing = await loadOutgoing(telegram, { tokenFile: "~/not-resolved" }, { stateDir: "/srv/state", importModule: async () => ({ create: () => { throw new Error("create reads the token file"); }, doctorChecks: () => [], onboardSteps: [] }) });
  assert.deepEqual([outgoing.machineName, outgoing.release()], [null, { ok: true, detail: "" }]);
});

/**
 * The plugin a command leaves, when the host file is changed by someone else while it is being released: `restored` records what it was asked to put back.
 * @param restored the list each thing the plugin is asked to put back is recorded in
 * @param putBack the answer the put-back gives
 */
/** The answer a put-back gives when a test does not say otherwise. */
const PUT_BACK: StepResult = { ok: true, detail: "put back" };

function leavingWhileTheFileChanges(restored: StepResult[], putBack: StepResult = PUT_BACK) {
  const released: StepResult = { ok: true, detail: RELEASED, settings: { released: [{ service: "ui", port: 9500, local: 5001 }] } };
  return (hostPath: string, left: Left[]) => async (plugin: CatalogPlugin, settings: PluginSettings): Promise<Outgoing> => {
    left.push({ plugin: plugin.name, settings, hostBefore: readFileSync(hostPath, "utf8") });
    return {
      machineName: TAILNET,
      release: () => { writeFileSync(hostPath, readFileSync(hostPath, "utf8").replace('"app"', '"other"')); return released; },
      restore: (given) => { restored.push(given); return putBack; },
    };
  };
}

test("A11-162: a save refused after the release (the file changed since the readers looked) puts the released plugin back and says so, so the file and the machine agree", async () => {
  const restored: StepResult[] = [];
  const host = scratch(SWITCHED, undefined, leavingWhileTheFileChanges(restored));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /the file changed since you looked: read it again\. tailscale had been released, so it was put back: put back/);
  assert.deepEqual(restored.map(({ settings }) => settings), [{ released: [{ service: "ui", port: 9500, local: 5001 }] }], "it was handed what its own release answered");
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.provider, "tailscale", "the file still names tailscale, which is served again");
});

test("A11-162: a plugin that cannot be put back is named as not put back, with its words", async () => {
  const host = scratch(SWITCHED, undefined, leavingWhileTheFileChanges([], { ok: false, detail: "run `atomaut start ui`" }));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /tailscale had been released, so it could NOT be put back: run `atomaut start ui`/);
});

test("A11-162: a plugin whose release removed nothing is not asked to put anything back", async () => {
  const restored: StepResult[] = [];
  const host = scratch(SWITCHED, undefined, (hostPath, left) => async (plugin, settings) => {
    const outgoing = await leavingWhileTheFileChanges(restored)(hostPath, left)(plugin, settings);
    return { ...outgoing, release: () => { outgoing.release(); return { ok: true, detail: "" }; } };
  });
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.deepEqual([restored.length, /put back/.test(result.err)], [0, false]);
});

test("A11-162: a plugin whose restore throws is named as not put back, with the error's words, and the refusal still comes", async () => {
  const host = scratch(SWITCHED, undefined, (hostPath, left) => async (plugin, settings) => {
    const outgoing = await leavingWhileTheFileChanges([])(hostPath, left)(plugin, settings);
    return { ...outgoing, restore: () => { throw new Error("tailscale is gone"); } };
  });
  const result = await host.run("enable", "local");
  assert.equal(result.status, 1);
  assert.match(result.err, /the file changed since you looked: read it again\. tailscale had been released, so it could NOT be put back: tailscale is gone/);
});

/** An outgoing loader that records in `given` the state directory it is loaded for. */
function recordingStateDirectory(given: string[]): OutgoingFactory {
  return async (_plugin, _settings, machine) => {
    given.push(machine.stateDir);
    return { machineName: null, release: () => ({ ok: true, detail: "" }) };
  };
}

test("HEY-600: the plugin a command leaves is loaded for the state directory the command's host file declares", async () => {
  const given: string[] = [];
  const declared = SWITCHED.replace('"clones"', '"stateDir": "/srv/state",\n  "clones"');
  const host = scratch(declared, undefined, () => recordingStateDirectory(given));
  assert.equal(await statusOf(host.run("enable", "local")), 0);
  assert.deepEqual(given, ["/srv/state"]);
});

test("HEY-600: loadOutgoing builds the plugin with the state directory it is given", async () => {
  const tailscale = present(buildCatalog().plugins.find(({ name }) => name === "tailscale"), "the tailscale plugin of the catalog");
  const built: string[] = [];
  const module = { create: (_settings: unknown, dependencies: BuiltWith) => { built.push(dependencies.stateDir); return {}; }, doctorChecks: () => [], onboardSteps: [], release: () => ({ ok: true, detail: "" }) };
  await loadOutgoing(tailscale, {}, { stateDir: join("/srv", "state"), importModule: async () => module });
  assert.deepEqual(built, ["/srv/state"]);
});
