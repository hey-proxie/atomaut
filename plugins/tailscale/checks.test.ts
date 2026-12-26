// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `tailscale` is a stand-in that holds a serve config in memory, and `probe` answers from a list
import { test } from "node:test";
import { DEFAULT_TERMINAL_PORT as CORE_TERMINAL_PORT } from "../../src/install/terminal.ts";
import { fakePluginRepairs } from "../../src/plugins/fakes/repairs.ts";
import type { Runnable } from "../../src/install/doctor/doctor-repair.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";
import { DEFAULT_TERMINAL_PORT, loopbackPort, tailnetChecks } from "./checks.ts";
import { createTailscale, freshState } from "./stub-program.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import type { ProbedDependencies } from "./checks.types.ts";
import type { TailscaleState } from "./stub.types.ts";
import type { ProbeRequest, PluginCheck } from "../../src/plugins/manifest.types.ts";
import assert from "node:assert/strict";

const NAME = "agents.tail1234.ts.net";
const SETTINGS = { port: 4800, uiPort: 4801, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}" };

/** A fresh stand-in, changed by `over`, serving this board's entries on 9443 and 9444 with Funnel off for both, as `tailscale serve status` prints them. */
function served(over: Partial<TailscaleState> = {}): TailscaleState {
  return freshState({
    ...over,
    web: {
      [`${NAME}:9443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } },
      [`${NAME}:9444`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } },
    },
  });
}

/** Deps whose `tailscale` is the stand-in over `state`, and whose probe answers `status` (null: nothing answers) and records what it was asked. */
function dependenciesOf(state: TailscaleState, status: number | null = 200): ProbedDependencies {
  const probed: ProbeRequest[] = [];
  return { probed, deps: fakePluginDependencies({ exec: createTailscale(state), env: { USER: "agent" }, probe: async (request) => { probed.push(request); return status; } }) };
}

const byName = (checks: readonly PluginCheck[]) => Object.fromEntries(checks.map((check) => [check.name, check]));

/**
 * The checks of the tailnet for `settings`, read over `dependencies`, by name.
 * @param settings the plugin's settings
 * @param dependencies what core gives the plugin
 */
const tailnetByName = async (settings: PluginSettings, dependencies: PluginDependencies) => byName(await tailnetChecks(settings, dependencies));

test("the terminal's default port is the one core starts the terminal service on, and a loopback address is read as core reads it", () => {
  assert.equal(DEFAULT_TERMINAL_PORT, CORE_TERMINAL_PORT);
  assert.equal(loopbackPort("http://127.0.0.1:7500/?ws={workspace}"), 7500);
  assert.equal(loopbackPort("http://localhost:7500/"), 7500);
  assert.equal(loopbackPort("https://agents.tail1234.ts.net:9444/?ws={workspace}"), null);
  assert.equal(loopbackPort(undefined), null);
});

test("with the board served, each port's entry, that it is not on Funnel, and that it answers under the machine's name are checked", async () => {
  const { deps: dependencies, probed } = dependenciesOf(served());
  const checks = await tailnetByName(SETTINGS, dependencies);
  for (const name of ["tailscale", "ui tailnet entry", "ui tailnet only", "ui tailnet answering", "terminal tailnet entry", "terminal tailnet only", "terminal tailnet answering"]) assert.equal(checks[name]?.ok, true, name);
  assert.equal(checks["ui tailnet entry"].detail, `https://${NAME}:9443/ serves 127.0.0.1:4801`);
  assert.deepEqual(probed.map(({ host, port, tls, servername, hostHeader }) => [host, port, tls, servername, hostHeader]),
    [["100.64.0.7", 9443, true, NAME, `${NAME}:9443`], ["100.64.0.7", 9444, true, NAME, `${NAME}:9444`]], "it connects to the address and names the machine, as a browser does by its name");
});

test("a served port with no entry, another entry, or Funnel on it fails with its fix", async () => {
  const none = await tailnetByName(SETTINGS, dependenciesOf(freshState()).deps);
  assert.equal(none["ui tailnet entry"].ok, false);
  assert.equal(none["ui tailnet entry"].fix, "run `atomaut start ui`");
  const open = served();
  open.funnel[`${NAME}:9443`] = true;
  const funnel = await tailnetByName(SETTINGS, dependenciesOf(open).deps);
  assert.equal(funnel["ui tailnet only"].ok, false);
  assert.match(funnel["ui tailnet only"].fix ?? "", /tailscale funnel --https=9443 off/);
  assert.equal(funnel["ui tailnet entry"].ok, true, "its entry is still there: only Funnel is wrong");
  const taken = freshState();
  taken.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const foreign = await tailnetByName(SETTINGS, dependenciesOf(taken).deps);
  assert.match(foreign["ui tailnet entry"].detail, /serves http:\/\/127\.0\.0\.1:9999 instead/);
  assert.match(foreign["ui tailnet entry"].fix ?? "", /set `tickets\.providers\.exposure\.tailnetPorts\.ui` to a port nothing serves/);
});

test("a node that is not Running, or no tailscale at all, is the one tailscale failure, with its fix", async () => {
  const stopped = await tailnetByName(SETTINGS, dependenciesOf(served({ backend: "Stopped" })).deps);
  assert.equal(stopped.tailscale.ok, false);
  assert.equal(stopped.tailscale.detail, "Tailscale is Stopped, not Running");
  assert.equal(stopped.tailscale.fix, "run `sudo tailscale up`, and turn MagicDNS on in the admin console");
  assert.equal(stopped["ui tailnet entry"], undefined, "no entry is judged on a node that is not Running");
  const absent = await tailnetByName(SETTINGS, fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }) }));
  assert.equal(absent.tailscale.detail, "tailscale is not on PATH");
  assert.equal(absent.tailscale.fix, "install Tailscale, then run `tailscale up`");
  const nameless = await tailnetByName(SETTINGS, dependenciesOf(freshState({ name: null })).deps);
  assert.equal(nameless.tailscale.detail, "this machine has no DNS name");
});

test("a served port that does not answer under the machine's name fails", async () => {
  const silent = await tailnetByName(SETTINGS, dependenciesOf(served(), null).deps);
  assert.equal(silent["terminal tailnet answering"].ok, false);
  assert.equal(silent["ui tailnet answering"].detail, `nothing answers https://${NAME}:9443/`);
  assert.equal(silent["ui tailnet answering"].fix, "read the service's log, then run `atomaut start ui` to restart it");
  const broken = await tailnetByName(SETTINGS, dependenciesOf(served(), 502).deps);
  assert.equal(broken["ui tailnet answering"].ok, false, "a service that is down behind serve answers 502, which is not an answer");
  const answered = await tailnetByName(SETTINGS, dependenciesOf(served(), 404).deps);
  assert.equal(answered["ui tailnet answering"].ok, true, "any status under 500 is an answer");
});

test("a serve config it cannot read fails the serve row and judges no entry from it", async () => {
  const state = freshState();
  const exec = createTailscale(state);
  const unreadable: PluginDependencies["exec"] = (file, commandArguments) => (commandArguments[0] === "serve" && commandArguments[1] === "status" ? { status: 0, stdout: JSON.stringify({ Web: "unreadable" }), stderr: "" } : exec(file, commandArguments));
  const checks = await tailnetByName(SETTINGS, fakePluginDependencies({ exec: unreadable }));
  assert.equal(checks["tailscale serve"].ok, false);
  assert.match(checks["tailscale serve"].detail, /did not answer/);
  assert.equal(checks["ui tailnet entry"], undefined, "no entry is read from a config that cannot be read");
});

test("ports the plugin could not serve on are one failure that names the setting", async () => {
  const checks = await tailnetChecks({ ...SETTINGS, tailnetPorts: { ui: 9443, terminal: 9443 } }, dependenciesOf(freshState()).deps);
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [["tailscale ports", false]]);
  assert.match(checks[0].detail, /ui and terminal must be different ports/);
});

test("the terminal's loopback port is the one tickets.terminal names, else the default, and the page's is uiPort", async () => {
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } };
  state.web[`${NAME}:9444`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } };
  const checks = await tailnetByName({}, dependenciesOf(state).deps);
  assert.equal(checks["ui tailnet entry"].ok, true, "uiPort defaults to 4748");
  assert.equal(checks["terminal tailnet entry"].ok, true, "no terminal address: the default 7318");
});

test("A11-279: doctor fails the row of each configured tailnet port that is not served, the other port's row staying green, and the fix names its service", async () => {
  const noTerminal = served();
  delete noTerminal.web[`${NAME}:9444`];
  const terminalGone = await tailnetByName(SETTINGS, dependenciesOf(noTerminal).deps);
  assert.equal(terminalGone["terminal tailnet entry"].ok, false);
  assert.equal(terminalGone["terminal tailnet entry"].detail, "nothing serves port 9444 on the tailnet");
  assert.equal(terminalGone["terminal tailnet entry"].fix, "run `atomaut start terminal`");
  assert.equal(terminalGone["ui tailnet entry"].ok, true, "the board's entry is still there");
  const noBoard = served();
  delete noBoard.web[`${NAME}:9443`];
  const boardGone = await tailnetByName(SETTINGS, dependenciesOf(noBoard).deps);
  assert.deepEqual([boardGone["ui tailnet entry"].ok, boardGone["terminal tailnet entry"].ok], [false, true]);
  const ports = { ...SETTINGS, tailnetPorts: { ui: 9500, terminal: 9501 } };
  const moved = await tailnetByName(ports, dependenciesOf(served()).deps);
  assert.equal(moved["ui tailnet entry"].detail, "nothing serves port 9500 on the tailnet", "a configured port other than the default is the one that is checked");
  assert.equal(moved["terminal tailnet entry"].detail, "nothing serves port 9501 on the tailnet");
});

/**
 * The `runs` of a row's repair that has something to run, or what item it names.
 * @param row the check's own line
 */
const holdOf = (row: PluginCheck): string | undefined => (row.repair === undefined ? undefined : row.repair.item ?? row.repair.runs);

test("A11-500: a lost entry or a silent port is repaired by core's start of the service, which the update leaves; Funnel and Tailscale's own login are left for a person as access", async () => {
  const repairs = fakePluginRepairs();
  const withRepairs = (state: TailscaleState, status: number | null = 200) => ({ ...dependenciesOf(state, status).deps, repairs });
  const none = await tailnetByName(SETTINGS, withRepairs(freshState(), null));
  assert.deepEqual([none["ui tailnet entry"].repair?.says, holdOf(none["ui tailnet entry"])], ["run `atomaut start ui`", "start"], "a service `atomaut stop` stopped had its entry taken off on purpose");
  assert.deepEqual([none["terminal tailnet answering"].repair?.says, holdOf(none["terminal tailnet answering"])], ["run `atomaut start terminal`", "start"]);
  assert.deepEqual(await (none["ui tailnet entry"].repair as Runnable).run(), { ok: true, line: "`atomaut start ui` ran" });
  assert.deepEqual(repairs.record.ran, [["start", "ui"]]);
  const silent = await tailnetByName(SETTINGS, withRepairs(served(), null));
  assert.equal(silent["ui tailnet answering"].repair?.says, "run `atomaut start ui`");
  assert.equal(silent["ui tailnet entry"].repair, undefined, "a passing row carries none");
  const taken = freshState();
  taken.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const foreign = await tailnetByName(SETTINGS, withRepairs(taken, null));
  assert.deepEqual([foreign["ui tailnet entry"].repair, foreign["ui tailnet answering"].repair], [undefined, undefined], "a port another entry holds needs a port chosen, which no command knows");
  const open = served();
  open.funnel[`${NAME}:9443`] = true;
  const onlyOpen = await tailnetByName(SETTINGS, withRepairs(open));
  assert.equal(holdOf(onlyOpen["ui tailnet only"]), "access");
  const stopped = await tailnetByName(SETTINGS, withRepairs(served({ backend: "Stopped" })));
  assert.equal(holdOf(stopped.tailscale), "access");
  const absent = await tailnetByName(SETTINGS, fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }), repairs }));
  assert.equal(holdOf(absent.tailscale), "access");
  const state = freshState();
  const exec = createTailscale(state);
  const unreadable: PluginDependencies["exec"] = (file, commandArguments) => (commandArguments[0] === "serve" && commandArguments[1] === "status" ? { status: 1, stdout: "", stderr: "" } : exec(file, commandArguments));
  const serveRow = await tailnetByName(SETTINGS, fakePluginDependencies({ exec: unreadable, repairs }));
  assert.equal(holdOf(serveRow["tailscale serve"]), "access");
  const fresh = await tailnetByName(SETTINGS, dependenciesOf(freshState()).deps);
  assert.equal(fresh["ui tailnet entry"].repair, undefined, "deps that give no repairs build no start");
  assert.equal(state.calls.some(([command, , off]) => command === "serve" && off !== undefined), false, "no repair is run by reading the rows");
});

test("HEY-410: a tailscale that was stopped is one failure that says to ask again, not to install or log in", async () => {
  const stopped = { status: null, stdout: "", stderr: "", signal: "SIGTERM" };
  const repairs = fakePluginRepairs();
  const [row, ...rest] = await tailnetChecks(SETTINGS, fakePluginDependencies({ exec: () => stopped, repairs }));
  assert.deepEqual([rest.length, row.detail, row.fix, row.repair], [0, "`tailscale status --json` did not answer", "run `atomaut doctor` again", undefined]);
});

test("HEY-410: a serve read that was stopped fails the serve row with the same fix", async () => {
  const stand = createTailscale(served());
  const exec: PluginDependencies["exec"] = (file, arguments_) => (arguments_[0] === "serve" ? { status: null, stdout: "", stderr: "", signal: "SIGTERM" } : stand(file, arguments_));
  const row = byName(await tailnetChecks(SETTINGS, fakePluginDependencies({ exec })))["tailscale serve"];
  assert.deepEqual([row.ok, row.fix, row.repair], [false, "run `atomaut doctor` again", undefined]);
});
