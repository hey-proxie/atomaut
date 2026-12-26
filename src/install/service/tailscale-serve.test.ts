// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl` and `systemctl` are a recording stand-in, and every unit is written into a temporary HOME
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { reapplyServes, runWithin, ServiceRefusal, startService, stopService, unitFor, type RunResult, type ServiceDependencies } from "../service.ts";
import { TAILSCALE_UNDER_TESTS } from "../../plugins/real-seams.ts";
import { TAILSCALE_MISSING } from "../../../plugins/tailscale/tailnet.ts";
import { done, ROOT, addSourceBuild, dependencies } from "./service-rig-fixture.ts";
import type { CheckBody, TailnetAnswers } from "./tailscale-serve.types.ts";

const STATUS = JSON.stringify({ BackendState: "Running", Self: { DNSName: "agents.tail1234.ts.net.", TailscaleIPs: ["100.64.0.7"] } });
/**
 * The agents host's serve config: Funnel on :443 for `/webhook`, a plain serve on :8443, and this board's own entry on :9443. The page and the terminal are served with `tailscale serve`, never Funnel.
 */
const AGENTS_HOST = JSON.stringify({
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 9443: { HTTPS: true } },
  Web: {
    "agents.tail1234.ts.net:443": { Handlers: { "/webhook": { Proxy: "http://127.0.0.1:8787" } } },
    "agents.tail1234.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:8788" } } },
    "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } },
  },
  AllowFunnel: { "agents.tail1234.ts.net:443": true },
});

const SERVED = { serve: "tailscale", uiPort: 4748 };

test("start ui with tickets.serve checks the tailnet, starts the unit, then serves its loopback port on the tailnet's 9443", async () => {
  const tailnet = onTailnet(SERVED);
  const started = await startService("ui", tailnet.deps);
  assert.equal(started.address, "https://agents.tail1234.ts.net:9443/");
  assert.deepEqual(tailnet.tailscale(), [
    "tailscale status --json",
    "tailscale serve status --json",
    "tailscale serve --bg --https=9443 http://127.0.0.1:4748",
  ]);
  assert.ok(tailnet.calls.indexOf("systemctl --user restart atomaut-ui.service") < tailnet.calls.indexOf("tailscale serve --bg --https=9443 http://127.0.0.1:4748"), "the serve call comes after the unit starts");
});

test("start terminal serves the port tickets.terminal names on loopback, not the default 7318", async () => {
  const tailnet = onTailnet({ ...SERVED, terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" });
  const started = await startService("terminal", tailnet.deps);
  assert.equal(started.address, "https://agents.tail1234.ts.net:9444/");
  assert.equal(tailnet.tailscale().at(-1), "tailscale serve --bg --https=9444 http://127.0.0.1:7400");
});

test("with tickets.serve absent, start of ui and terminal touches no tailscale", async () => {
  const plain = onTailnet({});
  const { address: uiAddress } = await startService("ui", plain.deps);
  assert.equal(uiAddress, null);
  const { address: terminalAddress } = await startService("terminal", plain.deps);
  assert.equal(terminalAddress, null);
  assert.deepEqual(plain.tailscale(), []);
});

test("with tickets.serve absent, stop touches no tailscale", async () => {
  const plain = onTailnet({});
  plain.files.set(unitFor("ui", plain.deps).path, "");
  await stopService("ui", plain.deps);
  assert.deepEqual(plain.tailscale(), []);
});

test("the instance and auto-update never touch tailscale, even with tickets.serve set", async () => {
  const served = onTailnet(SERVED);
  const { address: instanceAddress } = await startService("instance", served.deps);
  assert.equal(instanceAddress, null);
  const { address: updaterAddress } = await startService("auto-update", served.deps);
  assert.equal(updaterAddress, null);
  served.files.set(unitFor("instance", served.deps).path, "");
  await stopService("instance", served.deps);
  assert.deepEqual(served.tailscale(), []);
});

test("a port that is on Funnel, or that another entry serves, is refused before anything starts, and the fix is named", async () => {
  const funnel = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } } }, AllowFunnel: { "agents.tail1234.ts.net:9443": true } }) });
  await assert.rejects(startService("ui", funnel.deps), (error: unknown) => error instanceof ServiceRefusal
    && /on Funnel, which makes it public/.test(error.message) && /tickets\.providers\.exposure\.tailnetPorts\.ui/.test(error.message));
  assert.ok(funnel.calls.every((call) => !(call.includes("--bg") || call.startsWith("systemctl"))), "no unit was started and nothing was served");
  const foreign = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } } } }) });
  await assert.rejects(startService("ui", foreign.deps), /already serves http:\/\/127\.0\.0\.1:9999 on the tailnet/);
  assert.ok(foreign.calls.every((call) => !call.includes("--bg")));
});

test("a missing tailscale, a node that is not Running and a serve call the user may not make each say what to do", async () => {
  const missing = onTailnet(SERVED, { status: { status: null, stdout: "", stderr: "spawnSync tailscale ENOENT" } });
  await assert.rejects(startService("ui", missing.deps), (error: unknown) => error instanceof ServiceRefusal && error.message === TAILSCALE_MISSING);
  const stopped = onTailnet(SERVED, { status: done(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "agents.tail1234.ts.net." } })) });
  await assert.rejects(startService("ui", stopped.deps), /is not Running on this machine \(BackendState Stopped\): run `sudo tailscale up`/);
  const denied = onTailnet(SERVED, { put: { status: 1, stdout: "", stderr: "Access denied: serve config denied" } });
  await assert.rejects(startService("ui", denied.deps), (error: unknown) => error instanceof ServiceRefusal
    && error.message.startsWith("the ui service started on 127.0.0.1, but the exposure does not reach it:")
    && error.message.includes("run `sudo tailscale set --operator=alice`, then start the service again"));
  assert.ok(denied.calls.includes("systemctl --user restart atomaut-ui.service"), "the unit started before the serve call was refused, and the refusal says so");
});

test("stop ui removes its own entry and no other: the agents host's Funnel on :443 and its :8443 are never named", async () => {
  const tailnet = onTailnet(SERVED, { serve: AGENTS_HOST });
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", tailnet.deps);
  assert.deepEqual(tailnet.tailscale(), [
    "tailscale status --json",
    "tailscale serve status --json",
    "tailscale serve status --json",
    "tailscale serve --https=9443 off",
  ]);
  assert.ok(tailnet.calls.every((call) => !/funnel|reset/.test(call)), "no funnel and no reset");
});

test("stop leaves an entry that is not this board's, and says so when its own removal fails after the service stopped", async () => {
  const foreign = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } } } }) });
  foreign.files.set(unitFor("ui", foreign.deps).path, "");
  await stopService("ui", foreign.deps);
  assert.ok(foreign.calls.every((call) => !call.includes(" off")), "another's entry is not removed");
  const failing = onTailnet(SERVED, { serve: AGENTS_HOST, remove: { status: 1, stdout: "", stderr: "tailscaled is not running" } });
  failing.files.set(unitFor("ui", failing.deps).path, "");
  await assert.rejects(stopService("ui", failing.deps), (error: unknown) => error instanceof ServiceRefusal
    && error.message === "the ui service is stopped, but its entry on port 9443 was not removed: `tailscale serve --https=9443 off` failed: tailscaled is not running");
  assert.ok(failing.calls.includes("systemctl --user disable --now atomaut-ui.service"), "the service was stopped first");
});

test("a host file the tailnet cannot be checked from refuses before anything starts, and names the file", async () => {
  const hostPath = (t: ReturnType<typeof onTailnet>) => join(t.home, ".atomaut", "host.json");
  const notJson = onTailnet({});
  notJson.files.set(hostPath(notJson), "{ not json");
  await assert.rejects(startService("ui", notJson.deps), (error: unknown) => error instanceof ServiceRefusal && error.message.includes(`${hostPath(notJson)} is not valid JSON, so the exposure cannot be checked`));
  const list = onTailnet({});
  list.files.set(hostPath(list), "[]");
  await assert.rejects(startService("ui", list.deps), /does not hold a JSON object, so the exposure cannot be checked/);
  const badTickets = onTailnet({});
  badTickets.files.set(hostPath(badTickets), JSON.stringify({ tickets: "tailscale" }));
  await assert.rejects(startService("ui", badTickets.deps), /the `tickets` block of .* must be an object, so the exposure cannot be checked/);
  assert.deepEqual([...notJson.calls, ...list.calls, ...badTickets.calls], [], "no unit was written and no tailscale was asked");
  const unreadable = dependencies("linux", { answers: {}, overrides: { read: () => null, exists: () => true } });
  await assert.rejects(startService("ui", unreadable.deps), /exists but cannot be read, so the exposure cannot be checked/);
});

test("stop refuses, after it has stopped the unit, when the host file cannot be checked", async () => {
  const tailnet = onTailnet({});
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  tailnet.files.set(join(tailnet.home, ".atomaut", "host.json"), "{ not json");
  await assert.rejects(stopService("ui", tailnet.deps), /is not valid JSON, so the exposure cannot be checked/);
  assert.ok(tailnet.calls.includes("systemctl --user disable --now atomaut-ui.service"), "the unit was stopped first");
});

/** The exposure is a plugin, so a block that names `local` serves nothing. */
const LOCAL_BLOCK = { providers: { exposure: { provider: "local", uiPort: 4748 } } };

test("A11-162: with the exposure block on local, a start serves nothing and asks tailscale nothing, and a stop removes nothing: the restart after a switch from tailscale", async () => {
  const tailnet = onTailnet(LOCAL_BLOCK, { serve: AGENTS_HOST });
  const { address: uiAddress } = await startService("ui", tailnet.deps);
  const { address: terminalAddress } = await startService("terminal", tailnet.deps);
  const addresses = [uiAddress, terminalAddress];
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", tailnet.deps);
  assert.deepEqual(addresses, [null, null]);
  assert.deepEqual(tailnet.tailscale(), [], "the entries a tailscale exposure served were taken off the tailnet by `atomaut plugin enable local`, not by a restart");
  assert.ok(tailnet.calls.includes("systemctl --user restart atomaut-ui.service"), "and the services did start");
});

test("A11-162: a disabled tailscale block serves nothing either, and keeps its ports for `enable`", async () => {
  const tailnet = onTailnet({ providers: { exposure: { provider: "tailscale", enabled: false, tailnetPorts: { ui: 9500, terminal: 9501 } } } });
  const { address } = await startService("ui", tailnet.deps);
  assert.equal(address, null);
  assert.deepEqual(tailnet.tailscale(), []);
});

test("A11-162: the tailnet ports the block names are the ones served on, and the address says where", async () => {
  const tailnet = onTailnet({ providers: { exposure: { provider: "tailscale", uiPort: 4748, tailnetPorts: { ui: 9500, terminal: 9501 } } } });
  const started = await startService("ui", tailnet.deps);
  assert.equal(started.address, "https://agents.tail1234.ts.net:9500/");
  assert.equal(tailnet.tailscale().at(-1), "tailscale serve --bg --https=9500 http://127.0.0.1:4748");
});

test("A11-162: a tailnetPorts that names two equal ports refuses the start by name, before anything starts", async () => {
  const tailnet = onTailnet({ providers: { exposure: { provider: "tailscale", tailnetPorts: { ui: 9500, terminal: 9500 } } } });
  await assert.rejects(startService("ui", tailnet.deps), (error: unknown) => error instanceof ServiceRefusal && /tickets\.providers\.exposure\.tailnetPorts.*ui and terminal must be different ports, and both are 9500/.test(error.message));
  assert.deepEqual(tailnet.calls, [], "no unit was written and nothing was asked");
});

test("A11-162: an exposure handed in serves the port it names, with the readiness and claim it gives, and the address is its own origin", async () => {
  const exposure = createFakeExposure({ name: "board.example.net", ports: { ui: 8443, terminal: 8444 } });
  const tailnet = onTailnet({ uiPort: 4748 });
  const served = { ...tailnet.deps, exposure: async () => exposure };
  const { address } = await startService("ui", served);
  assert.equal(address, "https://board.example.net:8443/");
  assert.deepEqual(exposure.calls, ["machineName", "serve 8443"]);
  assert.equal(exposure.entries.get("8443")?.local, 4748);
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", served);
  assert.equal(exposure.entries.size, 0, "stop removed the one entry that was this service's");
  const refusing = Object.assign(createFakeExposure({ name: "board.example.net" }), { readiness: () => "the fake is not ready: run the fake" });
  await assert.rejects(startService("ui", { ...tailnet.deps, exposure: async () => refusing }), (error: unknown) => error instanceof ServiceRefusal && error.message === "the fake is not ready: run the fake");
  assert.deepEqual(refusing.calls, [], "and nothing was claimed or served");
});

test("A11-279: the service's own run refuses `tailscale` under the test runner, so a stand-in first on PATH is never started", () => {
  const directory = temporaryDirectory("run-within-");
  const log = join(directory, "calls.log");
  writeFileSync(join(directory, "tailscale"), `#!/bin/sh\necho "$*" >> "${log}"\n`);
  chmodSync(join(directory, "tailscale"), 0o755);
  withFirstOnPath(directory, () => assert.deepEqual(runWithin("tailscale", ["serve", "status", "--json"], 5_000), { status: null, stdout: "", stderr: TAILSCALE_UNDER_TESTS }));
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "the stand-in recorded no call");
});

function withFirstOnPath(directory: string, check: CheckBody) {
  const previousPath = process.env.PATH;
  try {
    process.env.PATH = `${directory}:${previousPath ?? ""}`;
    check();
  } finally {
    process.env.PATH = previousPath;
  }
}

const BOARD_ENTRY = { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } };
const TERMINAL_ENTRY = { Handlers: { "/": { Proxy: "http://127.0.0.1:7400" } } };
const serveConfig = (web: Record<string, unknown>) => JSON.stringify({ Web: Object.fromEntries(Object.entries(web).map(([port, entry]) => [`agents.tail1234.ts.net:${port}`, entry])) });
const TERMINAL_TICKETS = { ...SERVED, terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" };

/**
 * A tailnet machine whose ui and terminal units are registered and `running` as systemd says (`running` false: stopped), and whose serve config is `serve`.
 * @param options the machine's serve config, host file, answers and unit state
 * @param options.serve the serve config the tailnet answers with, as JSON
 * @param options.tickets the host file's `tickets`
 * @param options.answers what the tailnet's commands answer
 * @param options.running whether the units are running; defaults to true
 */
function registered({ serve, tickets = TERMINAL_TICKETS, answers = {}, running = true }: { serve: string; tickets?: Record<string, unknown>; answers?: Parameters<typeof onTailnet>[1]; running?: boolean }) {
  const tailnet = onTailnet(tickets, { ...answers, serve });
  for (const name of ["ui", "terminal"] as const) tailnet.files.set(unitFor(name, tailnet.deps).path, "");
  const run = tailnet.deps.run;
  const dependencies_: ServiceDependencies = { ...tailnet.deps, run: (file, arguments_) => (file === "systemctl" && arguments_[1] === "is-active" ? done(running ? "active\n" : "inactive\n") : run(file, arguments_)) };
  return { ...tailnet, deps: dependencies_ };
}

/** A machine on a tailnet: its `tailscale` answers as `answers` says, a host file with `tickets`, and every call made, in order. */
function onTailnet(tickets: Record<string, unknown>, answers: TailnetAnswers = {}) {
  const calls: string[] = [];
  const run = (file: string, arguments_: string[]): RunResult => {
    calls.push([file, ...arguments_].join(" "));
    if (file !== "tailscale") return done();
    if (arguments_[0] === "status") return answers.status ?? done(STATUS);
    if (arguments_[1] === "status") return done(answers.serve ?? "{}");
    if (arguments_.includes("off")) return answers.remove ?? done();
    return answers.put ?? done();
  };
  const made = dependencies("linux", { answers: {}, overrides: { run } });
  made.files.set(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: { a: "/src/a" }, tickets }));
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: ROOT }]));
  made.files.set(join(made.home, ".bun", "bin", "bun"), "");
  addSourceBuild(made.files, ROOT);
  return { ...made, calls, tailscale: () => calls.filter((call) => call.startsWith("tailscale")) };
}
const serveCalls = (t: ReturnType<typeof onTailnet>) => t.tailscale().filter((call) => call.includes("--bg") || call.includes(" off") || call.includes("reset"));

test("A11-279: after the host restarts with the board's and the terminal's serves gone, both are served again, each to its own loopback port", async () => {
  const tailnet = registered({ serve: serveConfig({}) });
  const checks = await reapplyServes(tailnet.deps);
  assert.deepEqual(checks, [{ service: "ui", state: "reapplied", port: 9443 }, { service: "terminal", state: "reapplied", port: 9444 }]);
  assert.deepEqual(serveCalls(tailnet), ["tailscale serve --bg --https=9443 http://127.0.0.1:4748", "tailscale serve --bg --https=9444 http://127.0.0.1:7400"]);
});

test("A11-279: a serve that is in place is left as it is, and only the missing one is put back", async () => {
  const both = registered({ serve: serveConfig({ 9443: BOARD_ENTRY, 9444: TERMINAL_ENTRY }) });
  const bothChecks = await reapplyServes(both.deps);
  assert.deepEqual(bothChecks.map(({ state }) => state), ["present", "present"]);
  assert.deepEqual(serveCalls(both), [], "nothing is served again");
  const onlyTerminalGone = registered({ serve: serveConfig({ 9443: BOARD_ENTRY }) });
  const goneChecks = await reapplyServes(onlyTerminalGone.deps);
  assert.deepEqual(goneChecks.map(({ service, state }) => `${service} ${state}`), ["ui present", "terminal reapplied"]);
  assert.deepEqual(serveCalls(onlyTerminalGone), ["tailscale serve --bg --https=9444 http://127.0.0.1:7400"]);
});

test("A11-279: a port another entry holds, or that is open to the internet, is reported and never replaced or removed", async () => {
  const other = registered({ serve: serveConfig({ 9443: { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } }, 9444: TERMINAL_ENTRY }) });
  const [ui, terminal] = await reapplyServes(other.deps);
  assert.deepEqual([ui.state, terminal.state], ["foreign", "present"]);
  assert.match(ui.why ?? "", /port 9443 already serves http:\/\/127\.0\.0\.1:9999 on the tailnet/);
  assert.deepEqual(serveCalls(other), []);
  const open = registered({ serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": BOARD_ENTRY, "agents.tail1234.ts.net:9444": TERMINAL_ENTRY }, AllowFunnel: { "agents.tail1234.ts.net:9443": true } }) });
  const [funnel] = await reapplyServes(open.deps);
  assert.match(funnel.why ?? "", /on Funnel, which makes it public/);
  assert.equal(funnel.state, "foreign");
  assert.deepEqual(serveCalls(open), []);
});

test("A11-279: a service `atomaut stop` stopped keeps its unit file and its serve stays off: it is not served again", async () => {
  const tailnet = registered({ serve: serveConfig({}), tickets: TERMINAL_TICKETS, answers: {}, running: false });
  assert.deepEqual(await reapplyServes(tailnet.deps), []);
  assert.deepEqual(tailnet.tailscale(), [], "and tailscale is not asked");
});

test("A11-279: a service that is not registered, and a host whose exposure serves nothing, are not checked", async () => {
  const unregistered = onTailnet(TERMINAL_TICKETS, { serve: serveConfig({}) });
  assert.deepEqual(await reapplyServes(unregistered.deps), []);
  assert.deepEqual(unregistered.tailscale(), [], "and tailscale is not asked");
  const local = registered({ serve: serveConfig({}), tickets: LOCAL_BLOCK });
  assert.deepEqual(await reapplyServes(local.deps), []);
  assert.deepEqual(local.tailscale(), []);
});

test("A11-279: a tailscale that is not running is a refused check for each service, with the sentence to act on, and nothing is served", async () => {
  const stopped = registered({ serve: serveConfig({}), tickets: TERMINAL_TICKETS, answers: { status: done(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "agents.tail1234.ts.net." } })) } });
  const stoppedChecks = await reapplyServes(stopped.deps);
  assert.deepEqual(stoppedChecks.map(({ state }) => state), ["refused", "refused"]);
  assert.match(stoppedChecks[0].why ?? "", /is not Running on this machine \(BackendState Stopped\)/);
  assert.deepEqual(serveCalls(stopped), []);
});

test("A11-279: a serve tailscale refuses is a refused check that says how to allow it, and a host file that cannot be read refuses the board's serve, and nothing is thrown", async () => {
  const denied = registered({ serve: serveConfig({}), tickets: TERMINAL_TICKETS, answers: { put: { status: 1, stdout: "", stderr: "Access denied: serve config denied" } } });
  const [refusedUi] = await reapplyServes(denied.deps);
  assert.equal(refusedUi.state, "refused");
  assert.match(refusedUi.why ?? "", /tailscale set --operator=alice/);
  const unreadable = registered({ serve: serveConfig({}) });
  unreadable.files.set(join(unreadable.home, ".atomaut", "host.json"), "{ not json");
  const unreadableChecks = await reapplyServes(unreadable.deps);
  assert.deepEqual(unreadableChecks.map(({ service, state }) => `${service} ${state}`), ["ui refused"], "the terminal's unit cannot even be worked out from it, so it counts as not registered");
});
