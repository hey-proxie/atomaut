import assert from "node:assert/strict";
import { existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { pluginRelease, stageRelease } from "../../install/terminal-holder/terminal-release.ts";
import { addRelease } from "../../install/terminal-holder/terminal-release-fixture.ts";
import { present } from "../../lib/present.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { exposedBy, pairingCode, runFromCommandLine, runOnThisTerminal, runPair, terminalPair } from "./pair-command.ts";
import type { AskedRequest, Exposed, PairDependencies, PairDependencyOptions, ProgramArgv, ProgramEnvironment, RanProgram, ServedOption, TerminalDependencies } from "./pair-command.types.ts";

/** A machine with no bun whose web UI has a prebuilt release, and the command `ticket:pair` would run on it. */
function releasedDevice() {
  const root = temporaryDirectory("pair-plugin-");
  const home = temporaryDirectory("pair-home-");
  const release = realpathSync(addRelease(root, "0.5.16-aaaa"));
  const device: TerminalDependencies = {
    env: { PATH: "/usr/bin" }, home, exists: existsSync,
    read: (path) => (path.endsWith("plugins.json") ? JSON.stringify([{ plugin_id: "devswha.ovis", plugin_root: root, source: { owner: "devswha", repo: "herdr-web-ui" } }]) : null),
  };
  const argvOf = () => (terminalPair(withTerminal({ served: false }), 7318, device) as ProgramArgv).argv;
  return { root, home, release, device, argvOf };
}

test("HEY-78: ticket:pair runs a release's own `plugin pair`, from the copy the service runs when it has made one, and needs no bun", () => {
  const { home, release, argvOf } = releasedDevice();
  assert.deepEqual(argvOf(), [join(release, "ovis-server"), "plugin", "pair"]);
  const staged = stageRelease({ directory: release, name: "0.5.16-aaaa", launcher: true }, {}, home);
  assert.deepEqual(argvOf(), [join(staged, "ovis-server"), "plugin", "pair"]);
});

test("HEY-78: ticket:pair still runs the copy's server when the release has gained a launcher the copy lacks, since pairing starts nothing", () => {
  const { root, home, release, device, argvOf } = releasedDevice();
  const launcher = join(release, "bin", "ovis-launcher");
  rmSync(launcher);
  const staged = stageRelease(present(pluginRelease(root, device), "the plugin release for the device"), {}, home);
  writeFileSync(launcher, "", { mode: 0o755 });
  assert.equal(existsSync(join(staged, "bin", "ovis-launcher")), false, "the copy was made before the release had one");
  assert.deepEqual(argvOf(), [join(staged, "ovis-server"), "plugin", "pair"]);
});

function machine() {
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: temporaryDirectory("ticket-pair-"), tickets: { uiPort: 4848 } });
  return { settings, key: boardKey(boardKeyPath(settings.stateDir)) };
}

test("ticket:pair asks this machine's board page for a code with the key from its file", async () => {
  const { settings, key } = machine();
  const asked: AskedRequest[] = [];
  const answer = async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), init });
    return Response.json({ code: "ABCD-EFGH", minutes: 10 }, { status: 200 });
  };
  assert.deepEqual(await pairingCode(settings, answer as typeof fetch), { code: "ABCD-EFGH", minutes: 10 });
  assert.equal(asked[0].url, "http://127.0.0.1:4848/api/pair-code");
  assert.equal(asked[0].init?.method, "POST");
  assert.deepEqual(asked[0].init?.headers, { "x-ticket-token": key });
});

const down = async () => { throw new TypeError("fetch failed"); };
const refuses = async () => new Response("{}", { status: 401 });

test("ticket:pair says so when no board is running, or the board refuses the key", async () => {
  const { settings } = machine();
  await assert.rejects(pairingCode(settings, down as typeof fetch), /no board page answers on 127\.0\.0\.1:4848: start it with atomaut ticket:ui/);
  await assert.rejects(pairingCode(settings, refuses as typeof fetch), /refused \(401\)/);
});

test("ticket:pair before any board has started says how to start one", async () => {
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: temporaryDirectory("ticket-pair-none-") });
  await assert.rejects(pairingCode(settings, (async () => { throw new Error("not asked"); }) as typeof fetch), /does not exist: start the instance once/);
});

const TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
const PLUGINS = JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1" }]);

/**
 * Settings with a terminal on this machine, and the tailscale exposure when `served` (the exposure itself is `pairDeps`'s: what the plugin says is its own).
 * @param given what the instance serves
 * @param given.served whether the tailscale exposure serves the board and the terminal
 * @param terminal the terminal address in the settings, or null for none
 */
function withTerminal({ served }: ServedOption, terminal: string | null = TERMINAL): TicketSettings {
  return parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: temporaryDirectory("ticket-pair-term-"), tickets: { uiPort: 4848, ...(terminal !== null && { terminal }), ...(served && { serve: "tailscale" }) } });
}

const NAME = "agents.tail1234.ts.net";

/** What an exposure that serves the page and the terminal on the tailnet says (under `name`, null while it cannot be read), and what one that serves nothing says. */
const tailnet = (name: string | null = NAME): Exposed => ({ ports: { ui: 9443, terminal: 9444 }, name, terminal: (port) => (name === null ? null : `https://${name}:${port}/?ws={workspace}&pane={pane}&view=terminal`) });
const loopback: Exposed = { ports: null, name: null, terminal: () => null };

/**
 * Deps for `runPair` that record what they print and run. The terminal's plugin is at `/h/...`, with bun installed under `~/.bun`.
 * @param options what to replace and what the exposure reports
 * @param options.over the deps to replace, by name
 * @param options.exposed what the exposure reports as served
 */
function pairDependencies({ over = {}, exposed = loopback }: PairDependencyOptions = {}) {
  const out: string[] = [];
  const error: string[] = [];
  const ran: RanProgram[] = [];
  const machine: TerminalDependencies = {
    env: { PATH: "/usr/bin:/bin" }, home: "/h",
    read: (path) => (path === "/h/.config/herdr/plugins.json" ? PLUGINS : null),
    exists: (path) => path === "/h/.bun/bin/bun",
  };
  const dependencies: PairDependencies = {
    board: async () => ({ code: "ABCD-EFGH", minutes: 10 }),
    terminal: () => machine,
    run: async (program) => { ran.push({ argv: program.argv, cwd: program.workingDirectory, env: program.environment }); return 0; },
    exposed: async () => exposed,
    out: (text) => { out.push(text); },
    err: (text) => { error.push(text); },
    ...over,
  };
  return { deps: dependencies, out, err: error, ran };
}

test("ticket:pair --terminal runs the plugin's own pair with the terminal service's environment, and types no path", async () => {
  const { deps, ran, out } = pairDependencies();
  assert.equal(await runPair("terminal", withTerminal({ served: false }), deps), 0);
  assert.equal(ran.length, 1);
  assert.deepEqual(ran[0].argv, ["/h/.bun/bin/bun", "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1/scripts/plugin.ts", "pair"]);
  assert.equal(ran[0].cwd, "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1");
  const environment = ran[0].env;
  assert.equal(environment.PORT, "7318");
  assert.equal(environment.HOST, "127.0.0.1");
  assert.equal(environment.HERDR_SOCKET, "/h/.config/herdr/sessions/tickets/herdr.sock", "the session's socket, which the plugin reads");
  assert.equal(environment.HERDR_PLUGIN_STATE_DIR, "/h/.local/state/herdr-web-ui-tickets");
  assert.equal(environment.HERDR_PLUGIN_CONFIG_DIR, "/h/.config/herdr-web-ui-tickets");
  assert.equal(environment.HERDR_PLUGIN_ROOT, "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1");
  assert.equal(environment.PATH, "/h/.bun/bin:/usr/bin:/bin", "bun's directory first, as the service runs it");
  assert.deepEqual(out, ["  open http://127.0.0.1:7318/ within 10 minutes, and enter the code there. It works once.\n"], "the board prints its own line after the plugin's output");
});

test("ticket:pair with no flag prints the board's code alone when the terminal is not served for this instance", async () => {
  const { deps, ran, out, err } = pairDependencies();
  assert.equal(await runPair("both", withTerminal({ served: false }), deps), 0);
  assert.equal(ran.length, 0, "the plugin is not run");
  assert.deepEqual(out, ["ABCD-EFGH\n  type it into http://127.0.0.1:4848/ within 10 minutes. It works once.\n"]);
  assert.deepEqual(err, []);
});

test("ticket:pair on an exposure that serves the terminal prints the board's code, then the terminal's, and the address to open", async () => {
  const { deps, ran, out } = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }), deps), 0);
  assert.equal(ran.length, 1);
  assert.equal(out[0], "ABCD-EFGH\n  type it into http://127.0.0.1:4848/ within 10 minutes. It works once.\n");
  assert.equal(out[1], "  open https://agents.tail1234.ts.net:9444/ within 10 minutes, and enter the code there. It works once.\n");
});

test("ticket:pair --board prints the board's code and never runs the plugin, even when the terminal is served", async () => {
  const { deps, ran, out } = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("board", withTerminal({ served: true }), deps), 0);
  assert.equal(ran.length, 0);
  assert.equal(out.length, 1);
});

test("ticket:pair with the terminal down exits 1 with the fix, after the board's code is printed", async () => {
  const { deps, out, err } = pairDependencies({ over: { run: async () => 1 }, exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }), deps), 1);
  assert.match(out[0], /^ABCD-EFGH/, "the board's code is still printed");
  assert.match(err.join(""), /atomaut start terminal/);
  assert.match(err.join(""), /ticket:pair --terminal/);
});

test("ticket:pair names what is missing for a terminal that cannot pair: onboard, bun, or the plugin", async () => {
  const noPlugin = pairDependencies({ over: { terminal: () => ({ env: {}, home: "/h", read: () => null, exists: () => true }) } });
  assert.equal(await runPair("terminal", withTerminal({ served: false }), noPlugin.deps), 1);
  assert.match(noPlugin.err.join(""), /herdr web ui is not installed: run `atomaut onboard`/);
  const noBun = pairDependencies({ over: { terminal: () => ({ env: { PATH: "/usr/bin" }, home: "/h", read: () => PLUGINS, exists: () => false }) } });
  assert.equal(await runPair("terminal", withTerminal({ served: false }), noBun.deps), 1);
  assert.match(noBun.err.join(""), /bun is not installed/);
});

test("ticket:pair --terminal refuses a terminal another machine serves, and names where to run it; a served board names it too, an unserved one says nothing", async () => {
  const remote = "https://other.example.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  const asked = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("terminal", withTerminal({ served: true }, remote), asked.deps), 1);
  assert.equal(asked.ran.length, 0);
  assert.match(asked.err.join(""), /another machine serves: run `atomaut ticket:pair --terminal` there/);
  const unserved = pairDependencies();
  assert.equal(await runPair("both", withTerminal({ served: false }, remote), unserved.deps), 0, "a code for the board is still printed and no failure is counted");
  assert.equal(unserved.out.length, 1, "a plain board says nothing about a terminal another machine serves");
  assert.equal(unserved.ran.length, 0);
  const served = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }, remote), served.deps), 0);
  assert.match(served.out.join(""), /which another machine serves: run `atomaut ticket:pair --terminal` there/, "a served board names where the terminal is paired");
  assert.equal(served.ran.length, 0);
});

test("ticket:pair says a terminal that is not set up is set up with onboard, and prints the board's code first", async () => {
  const { deps, out, err } = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }, null), deps), 0);
  assert.match(out[0], /^ABCD-EFGH/);
  assert.equal(err.length, 0, "no terminal is wanted without tickets.terminal");
  const forced = pairDependencies();
  assert.equal(await runPair("terminal", withTerminal({ served: false }, null), forced.deps), 1);
  assert.match(forced.err.join(""), /tickets.terminal is not set.*run `atomaut onboard`/);
});

test("ticket:pair keeps the board's code when the board is not running, and still pairs the terminal", async () => {
  const { deps, ran, err } = pairDependencies({ over: { board: async () => { throw new Error("no board page answers on 127.0.0.1:4848: start it with atomaut ticket:ui"); } }, exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }), deps), 1);
  assert.equal(ran.length, 1, "the terminal's code is still asked for");
  assert.match(err.join(""), /start it with atomaut ticket:ui/);
});

test("ticket:pair pairs this machine's own terminal when tickets.terminal is its tailnet address, which the service listens on the default port of", async () => {
  const own = "https://agents.tail1234.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  const { deps, ran, out } = pairDependencies({ exposed: tailnet() });
  assert.equal(await runPair("both", withTerminal({ served: true }, own), deps), 0);
  assert.equal(ran.length, 1, "the plugin is run, on the port the service listens on");
  assert.equal(ran[0].env.PORT, "7318");
  assert.equal(out[1], "  open https://agents.tail1234.ts.net:9444/ within 10 minutes, and enter the code there. It works once.\n");
});

test("terminalPair finds the plugin in the root herdr's plugins.json names, under XDG's config directory when it is set", () => {
  const xdg: TerminalDependencies = { env: { XDG_CONFIG_HOME: "/x", PATH: "/usr/bin" }, home: "/h", read: (path) => (path === "/x/herdr/plugins.json" ? PLUGINS : null), exists: (path) => path === "/h/.bun/bin/bun" };
  const program = terminalPair(withTerminal({ served: false }), 7318, xdg);
  assert.equal(typeof program, "object");
  assert.deepEqual((program as ProgramArgv).argv, ["/h/.bun/bin/bun", "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1/scripts/plugin.ts", "pair"]);
  assert.equal((program as ProgramEnvironment).environment.HERDR_SOCKET, "/x/herdr/sessions/tickets/herdr.sock", "the socket is under XDG's herdr directory");
});

test("ticket:pair says so, rather than blaming another machine, when the exposure cannot name this machine to tell its terminal apart", async () => {
  const own = "https://agents.tail1234.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  const unreadable = pairDependencies({ exposed: tailnet(null) });
  assert.equal(await runPair("both", withTerminal({ served: true }, own), unreadable.deps), 0);
  assert.equal(unreadable.ran.length, 0);
  assert.match(unreadable.out.join(""), /this machine's name cannot be read from the exposure/);
  assert.doesNotMatch(unreadable.out.join(""), /another machine/);
  const pairing = pairDependencies({ exposed: tailnet(null) });
  assert.equal(await runPair("terminal", withTerminal({ served: true }, own), pairing.deps), 1);
  assert.match(pairing.err.join(""), /cannot be read.*ticket:pair` again/);
});

test("A11-162: exposedBy asks the exposure for its ports first and for a name only when it serves something, so a loopback-only exposure is never asked who this machine is", async () => {
  const local = createFakeExposure();
  const localReading = await exposedBy(local)();
  assert.deepEqual({ ports: localReading.ports, name: localReading.name }, { ports: null, name: null });
  assert.deepEqual(local.calls, [], "and nothing was asked of it");
  const named = createFakeExposure({ name: NAME });
  const exposed = await exposedBy(named)();
  assert.deepEqual([exposed.ports, exposed.name, exposed.terminal(9444)], [{ ui: 9443, terminal: 9444 }, NAME, `https://${NAME}:9444/?ws={workspace}&pane={pane}&view=terminal`]);
  const unnamed = await exposedBy(Object.assign(createFakeExposure({ name: NAME }), { machineName: async () => null }))();
  assert.equal(unnamed.terminal(9444), null, "an exposure that cannot name this machine gives no terminal address");
});

/** A program that runs this node with `script`, in the temporary directory, under `environment`: it prints nothing, so the inherited output stays clean.
 * @param script the JavaScript the node process runs
 */
const nodeProgram = (script: string) => ({ argv: [process.execPath, "-e", script], environment: {}, workingDirectory: temporaryDirectory("ticket-pair-run-") });

test("A11-433: runOnThisTerminal runs the plugin without holding the event loop, and answers its exit status once it has exited", async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 10);
  try {
    assert.equal(await runOnThisTerminal(nodeProgram("setTimeout(() => process.exit(3), 300)")), 3, "the plugin's own exit status");
    assert.ok(ticks >= 5, `the loop turned while the plugin ran (${ticks} ticks of 10 ms in 300 ms)`);
  } finally {
    clearInterval(timer);
  }
});

test("A11-433: runOnThisTerminal runs the program in its working directory, under its environment over this process's", async () => {
  const program = nodeProgram("process.exit(process.cwd() === process.env.WANT_CWD && process.env.PATH ? 0 : 7)");
  assert.equal(await runOnThisTerminal({ ...program, environment: { WANT_CWD: program.workingDirectory } }), 0);
});

test("A11-433: runOnThisTerminal answers 1 and says why when the program cannot start", async () => {
  const said: string[] = [];
  const missing = { argv: ["/nonexistent/bun", "pair"], environment: {}, workingDirectory: temporaryDirectory("ticket-pair-run-") };
  assert.equal(await runOnThisTerminal(missing, (text) => { said.push(text); }), 1);
  assert.match(said.join(""), /^ticket:pair: spawn \/nonexistent\/bun ENOENT\n$/);
});

test("A11-433: runOnThisTerminal answers 1 when a signal ends the program, which has no exit status", async () => {
  assert.equal(await runOnThisTerminal(nodeProgram("process.kill(process.pid, 'SIGTERM')")), 1);
});

test("ticket:pair named both --board and --terminal says so and ends 1", async () => {
  const program = new URL("../../commands/ticket-mode/pair-cli.ts", import.meta.url);
  const ran = await inProcess(asProgram(program, ["--board", "--terminal"], () => exitCodeOf(runFromCommandLine)));
  assert.deepEqual([ran.status, ran.stdout, ran.stderr], [1, "", "ticket:pair: name --board or --terminal, not both: with neither, both codes are printed\n"]);
});
