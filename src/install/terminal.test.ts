// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over strings; nothing is read or run
import { test } from "node:test";
import { effectiveTerminal, herdrConfigDirectory, herdrSocket, localTerminalPort, loopbackPort, PAIRING_STEPS, pluginConfigDirectory, pluginRoot, terminalAddress, terminalPairProgram, terminalProgram, terminalTarget } from "./terminal.ts";
import type { DatedRoot } from "./terminal.types.ts";
import assert from "node:assert/strict";

const RELEASE = "/h/.agent-org/terminal/releases/0.5.16-aaaa";
const released = { env: { XDG_CONFIG_HOME: "/x" }, home: "/h", session: "work", port: 7400, root: "/r", release: RELEASE, launcher: true, bun: "/h/.bun/bin/bun", path: "/usr/bin" };

test("HEY-78: a prebuilt release runs under its launcher, from its own folder, with the session's socket under both names", () => {
  const program = terminalProgram(released);
  assert.deepEqual(program.argv, [`${RELEASE}/bin/ovis-launcher`, `${RELEASE}/ovis-server`, "launch-plan"]);
  assert.equal(program.workingDirectory, RELEASE);
  assert.deepEqual(program.environment, {
    PORT: "7400", HOST: "127.0.0.1", HERDR_SOCKET: "/x/herdr/sessions/work/herdr.sock", HERDR_SOCKET_PATH: "/x/herdr/sessions/work/herdr.sock",
    HERDR_PLUGIN_ROOT: RELEASE, OVIS_SOURCE_ROOT: RELEASE, OVIS_PLUGIN_CHECKOUT: "/r",
    HERDR_PLUGIN_STATE_DIR: "/h/.local/state/herdr-web-ui-work", HERDR_PLUGIN_CONFIG_DIR: "/h/.config/herdr-web-ui-work", HERDR_WEB_TELEMETRY: "0",
    PATH: "/h/.bun/bin:/usr/bin",
  });
  assert.equal(terminalProgram({ ...released, bun: null }).environment.PATH, "/usr/bin", "a release needs no bun");
});

test("HEY-78: a release with no launcher runs its server's supervisor, under the same environment", () => {
  const program = terminalProgram({ ...released, launcher: false });
  assert.deepEqual(program.argv, [`${RELEASE}/ovis-server`, "supervisor"]);
  assert.deepEqual(program.environment, terminalProgram(released).environment);
});

test("HEY-78: a plugin with no release runs its supervisor under bun, with the environment it had", () => {
  const { environment, argv } = terminalProgram({ ...released, release: null });
  assert.deepEqual(argv, ["/h/.bun/bin/bun", "/r/server/supervisor.ts"]);
  assert.deepEqual(Object.keys(environment), ["PORT", "HOST", "HERDR_SOCKET", "HERDR_PLUGIN_ROOT", "HERDR_PLUGIN_STATE_DIR", "HERDR_PLUGIN_CONFIG_DIR", "HERDR_WEB_TELEMETRY", "PATH"]);
  assert.equal(environment.HERDR_PLUGIN_ROOT, "/r");
});

test("HEY-78: a release is paired with its server's own `plugin pair`, under the service's environment", () => {
  const pair = terminalPairProgram(released);
  assert.deepEqual(pair.argv, [`${RELEASE}/ovis-server`, "plugin", "pair"]);
  assert.equal(pair.workingDirectory, RELEASE);
  assert.deepEqual(pair.environment, terminalProgram(released).environment);
});

test("on the tailnet, the board's terminal address is the tailnet's, unless the stored one names another machine", () => {
  const tailnet = "https://agents.tail1234.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  const other = "https://other.example.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(effectiveTerminal(null, tailnet), tailnet);
  assert.equal(effectiveTerminal(terminalAddress(7318), tailnet), tailnet);
  assert.equal(effectiveTerminal("http://localhost:7400/?ws={workspace}&pane={pane}&view=terminal", tailnet), tailnet);
  assert.equal(effectiveTerminal(other, tailnet), other);
  assert.equal(effectiveTerminal(terminalAddress(7318), null), terminalAddress(7318), "without a tailnet address, the stored one is handed over");
  assert.equal(terminalTarget({ tickets: { terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" } }).port, 7400, "the stored loopback port is still the terminal's");
});

test("herdr web ui's directory is read from herdr's plugins.json, and an absent or foreign file gives none", () => {
  const root = "/home/agent/.config/herdr/plugins/github/devswha.herdr-web-ui-210f619d6b7b";
  assert.equal(pluginRoot(JSON.stringify([{ plugin_id: "other" }, { plugin_id: "devswha.herdr-web-ui", plugin_root: root }])), root);
  assert.equal(pluginRoot(null), null);
  assert.equal(pluginRoot("not json"), null);
  assert.equal(pluginRoot(JSON.stringify({ plugin_id: "devswha.herdr-web-ui" })), null);
  assert.equal(pluginRoot(JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "relative" }])), null);
});

const entry = (id: string, ref: string, { root, at }: DatedRoot) => ({ plugin_id: id, plugin_root: root, source: { kind: "github", owner: "devswha", repo: "herdr-web-ui", requested_ref: ref, installed_unix_ms: at } });

test("A11-287: herdr web ui's directory is the newest copy's when a renamed manifest id left two, and a lone renamed entry's", () => {
  const oldRoot = "/home/agent/.config/herdr/plugins/github/devswha.herdr-web-ui-210f619d6b7b";
  const newRoot = "/home/agent/.config/herdr/plugins/github/devswha.ovis-aa47ee43150f";
  const both = [entry("devswha.herdr-web-ui", "v0.4.13", { root: oldRoot, at: 1 }), entry("devswha.ovis", "v0.4.16", { root: newRoot, at: 2 })];
  assert.equal(pluginRoot(JSON.stringify(both)), newRoot);
  const lone = [entry("devswha.ovis", "v0.4.16", { root: newRoot, at: 2 })];
  assert.equal(pluginRoot(JSON.stringify(lone)), newRoot, "a lone renamed entry, as a fresh onboard leaves it");
  const relative = [entry("devswha.ovis", "v0.4.16", { root: "relative", at: 2 })];
  assert.equal(pluginRoot(JSON.stringify(relative)), null);
});

test("the address onboard writes names the run's workspace and pane, and its port is read back as loopback", () => {
  assert.equal(terminalAddress(7318), "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal");
  assert.equal(loopbackPort(terminalAddress(7318)), 7318);
  assert.equal(loopbackPort("http://localhost:9000?pane={pane}"), 9000);
  assert.equal(loopbackPort("https://agents.example.ts.net/?pane={pane}"), null);
  assert.equal(loopbackPort("http://127.0.0.1.evil.example:80/"), null);
  assert.equal(loopbackPort(undefined), null);
});

test("the terminal serves tickets.herdrSession on tickets.terminal's port, and tickets on 7318 by default", () => {
  assert.deepEqual(terminalTarget({}), { session: "tickets", port: 7318 });
  assert.deepEqual(terminalTarget({ tickets: { providers: { exposure: { provider: "local", terminal: "http://127.0.0.1:7410/?ws={workspace}" } } } }).port, 7410,
    "the exposure block's address is the one the service serves, after doctor --fix moved it (A11-144)");
  assert.deepEqual(terminalTarget({ tickets: { herdrSession: "work", terminal: "http://127.0.0.1:7400/?ws={workspace}" } }), { session: "work", port: 7400 });
  assert.deepEqual(terminalTarget({ tickets: { herdrSession: "../x", terminal: "https://elsewhere/?ws={workspace}" } }), { session: "tickets", port: 7318 });
});

test("the supervisor gets HERDR_SOCKET for its session, which the plugin reads, and bun's directory first on PATH", () => {
  const program = terminalProgram({ env: { XDG_CONFIG_HOME: "/x" }, home: "/h", session: "tickets", port: 7318, root: "/r", bun: "/h/.bun/bin/bun", path: "/usr/bin" });
  assert.deepEqual(program.argv, ["/h/.bun/bin/bun", "/r/server/supervisor.ts"]);
  assert.equal(program.environment.HERDR_SOCKET, "/x/herdr/sessions/tickets/herdr.sock");
  assert.equal(program.environment.HERDR_SOCKET_PATH, undefined);
  assert.equal(program.environment.PATH, "/h/.bun/bin:/usr/bin");
  assert.equal(herdrConfigDirectory({ XDG_CONFIG_HOME: "relative" }, "/h"), "/h/.config/herdr");
  assert.equal(herdrSocket({}, "/h", "work"), "/h/.config/herdr/sessions/work/herdr.sock");
});

test("ticket:pair's plugin command runs under the service's own environment, so the plugin reads the directories the service runs with", () => {
  const options = { env: { XDG_CONFIG_HOME: "/x" }, home: "/h", session: "work", port: 7400, root: "/r", bun: "/h/.bun/bin/bun", path: "/usr/bin" };
  const pair = terminalPairProgram(options);
  assert.deepEqual(pair.argv, ["/h/.bun/bin/bun", "/r/scripts/plugin.ts", "pair"]);
  assert.equal(pair.workingDirectory, "/r");
  assert.deepEqual(pair.environment, terminalProgram(options).environment, "the same environment the service is started with, so the two cannot drift");
  assert.equal(pair.environment.HERDR_PLUGIN_CONFIG_DIR, pluginConfigDirectory("/h", "work"));
  assert.equal(pair.environment.HERDR_PLUGIN_CONFIG_DIR, "/h/.config/herdr-web-ui-work");
});

test("the pairing steps name both codes, the board's and the terminal's, and the flag that prints the terminal's", () => {
  assert.match(PAIRING_STEPS, /atomaut ticket:pair`/);
  assert.match(PAIRING_STEPS, /atomaut ticket:pair --terminal`/);
});

test("the worker terminal on this machine is its loopback port, or its own tailnet address's default port, and another machine's address is none", () => {
  const own = "https://agents.tail1234.ts.net:9444/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(localTerminalPort(terminalAddress(7400), "agents.tail1234.ts.net"), 7400, "a loopback address names its own port");
  assert.equal(localTerminalPort(own, "agents.tail1234.ts.net"), 7318, "the tailnet address of this machine is served on the default port");
  assert.equal(localTerminalPort(own, "other.tail1234.ts.net"), null, "another machine's tailnet address is not this machine's");
  assert.equal(localTerminalPort(own, null), null, "a name that cannot be read is not this machine's");
  assert.equal(localTerminalPort(null, "agents.tail1234.ts.net"), null, "no terminal is set");
  assert.equal(localTerminalPort("not a web address {pane}", "agents.tail1234.ts.net"), null);
});
