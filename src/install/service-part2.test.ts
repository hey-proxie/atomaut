/**
 * Split out of `src/install/service.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import {
  reapplyServes, runWithin, ServiceRefusal, serviceStateAsync, startService, stopService,
  unitFor,
} from "./service.ts";
import { TAILSCALE_UNDER_TESTS } from "../plugins/real-seams.ts";

import {
  AGENTS_HOST, BOARD_ENTRY, LOCAL_BLOCK, SERVED, TERMINAL_ENTRY, TERMINAL_TICKETS,
  assertAsyncReadMatches, deps, done, onTailnet, registered, serveCalls, serveConfig,
  withFirstOnPath,
} from "./service.test.support.ts";

test("stop leaves an entry that is not this board's, and says so when its own removal fails after the service stopped", async () => {
  const foreign = onTailnet(SERVED, { serve: JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } } } }) });
  foreign.files.set(unitFor("ui", foreign.deps).path, "");
  await stopService("ui", foreign.deps);
  assert.ok(!foreign.calls.some((call) => call.includes(" off")), "another's entry is not removed");
  const failing = onTailnet(SERVED, { serve: AGENTS_HOST, remove: { status: 1, stdout: "", stderr: "tailscaled is not running" } });
  failing.files.set(unitFor("ui", failing.deps).path, "");
  await assert.rejects(stopService("ui", failing.deps), (err: unknown) => err instanceof ServiceRefusal
    && err.message === "the ui service is stopped, but its entry on port 9443 was not removed: `tailscale serve --https=9443 off` failed: tailscaled is not running");
  assert.ok(failing.calls.includes("systemctl --user disable --now atomaut-ui.service"), "the service was stopped first");
});

test("a host file the tailnet cannot be checked from refuses before anything starts, and names the file", async () => {
  const hostPath = (t: ReturnType<typeof onTailnet>) => join(t.home, ".atomaut", "host.json");
  const notJson = onTailnet({});
  notJson.files.set(hostPath(notJson), "{ not json");
  await assert.rejects(startService("ui", notJson.deps), (err: unknown) => err instanceof ServiceRefusal && err.message.includes(`${hostPath(notJson)} is not valid JSON, so the exposure cannot be checked`));
  const list = onTailnet({});
  list.files.set(hostPath(list), "[]");
  await assert.rejects(startService("ui", list.deps), /does not hold a JSON object, so the exposure cannot be checked/);
  const badTickets = onTailnet({});
  badTickets.files.set(hostPath(badTickets), JSON.stringify({ tickets: "tailscale" }));
  await assert.rejects(startService("ui", badTickets.deps), /the `tickets` block of .* must be an object, so the exposure cannot be checked/);
  assert.deepEqual([...notJson.calls, ...list.calls, ...badTickets.calls], [], "no unit was written and no tailscale was asked");
  const unreadable = deps("linux", {}, { read: () => null, exists: () => true });
  await assert.rejects(startService("ui", unreadable.deps), /exists but cannot be read, so the exposure cannot be checked/);
});

test("stop refuses, after it has stopped the unit, when the host file cannot be checked", async () => {
  const tailnet = onTailnet({});
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  tailnet.files.set(join(tailnet.home, ".atomaut", "host.json"), "{ not json");
  await assert.rejects(stopService("ui", tailnet.deps), /is not valid JSON, so the exposure cannot be checked/);
  assert.ok(tailnet.calls.includes("systemctl --user disable --now atomaut-ui.service"), "the unit was stopped first");
});

test("A11-162: with the exposure block on local, a start serves nothing and asks tailscale nothing, and a stop removes nothing: the restart after a switch from tailscale", async () => {
  const tailnet = onTailnet(LOCAL_BLOCK, { serve: AGENTS_HOST });
  const addresses = [(await startService("ui", tailnet.deps)).address, (await startService("terminal", tailnet.deps)).address];
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", tailnet.deps);
  assert.deepEqual(addresses, [null, null]);
  assert.deepEqual(tailnet.tailscale(), [], "the entries a tailscale exposure served were taken off the tailnet by `atomaut plugin enable local`, not by a restart");
  assert.ok(tailnet.calls.includes("systemctl --user restart atomaut-ui.service"), "and the services did start");
});

test("A11-162: a disabled tailscale block serves nothing either, and keeps its ports for `enable`", async () => {
  const tailnet = onTailnet({ providers: { exposure: { provider: "tailscale", enabled: false, tailnetPorts: { ui: 9500, terminal: 9501 } } } });
  assert.equal((await startService("ui", tailnet.deps)).address, null);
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
  await assert.rejects(startService("ui", tailnet.deps), (err: unknown) => err instanceof ServiceRefusal && /tickets\.providers\.exposure\.tailnetPorts.*ui and terminal must be different ports, and both are 9500/.test(err.message));
  assert.deepEqual(tailnet.calls, [], "no unit was written and nothing was asked");
});

test("A11-162: an exposure handed in serves the port it names, with the readiness and claim it gives, and the address is its own origin", async () => {
  const exposure = createFakeExposure("board.example.net", { ui: 8443, terminal: 8444 });
  const tailnet = onTailnet({ uiPort: 4748 });
  const served = { ...tailnet.deps, exposure: async () => exposure };
  assert.equal((await startService("ui", served)).address, "https://board.example.net:8443/");
  assert.deepEqual(exposure.calls, ["machineName", "serve 8443"]);
  assert.equal(exposure.entries.get("8443")?.local, 4748);
  tailnet.files.set(unitFor("ui", tailnet.deps).path, "");
  await stopService("ui", served);
  assert.equal(exposure.entries.size, 0, "stop removed the one entry that was this service's");
  const refusing = Object.assign(createFakeExposure("board.example.net"), { readiness: () => "the fake is not ready: run the fake" });
  await assert.rejects(startService("ui", { ...tailnet.deps, exposure: async () => refusing }), (err: unknown) => err instanceof ServiceRefusal && err.message === "the fake is not ready: run the fake");
  assert.deepEqual(refusing.calls, [], "and nothing was claimed or served");
});

test("A11-279: the service's own run refuses `tailscale` under the test runner, so a stand-in first on PATH is never started", () => {
  const dir = tmpDir("run-within-");
  const log = join(dir, "calls.log");
  writeFileSync(join(dir, "tailscale"), `#!/bin/sh\necho "$*" >> "${log}"\n`);
  chmodSync(join(dir, "tailscale"), 0o755);
  withFirstOnPath(dir, () => assert.deepEqual(runWithin("tailscale", ["serve", "status", "--json"], 5_000), { status: null, stdout: "", stderr: TAILSCALE_UNDER_TESTS }));
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "the stand-in recorded no call");
});

test("A11-279: after the host restarts with the board's and the terminal's serves gone, both are served again, each to its own loopback port", async () => {
  const tailnet = registered(serveConfig({}));
  const checks = await reapplyServes(tailnet.deps);
  assert.deepEqual(checks, [{ service: "ui", state: "reapplied", port: 9443 }, { service: "terminal", state: "reapplied", port: 9444 }]);
  assert.deepEqual(serveCalls(tailnet), ["tailscale serve --bg --https=9443 http://127.0.0.1:4748", "tailscale serve --bg --https=9444 http://127.0.0.1:7400"]);
});

test("A11-279: a serve that is in place is left as it is, and only the missing one is put back", async () => {
  const both = registered(serveConfig({ 9443: BOARD_ENTRY, 9444: TERMINAL_ENTRY }));
  assert.deepEqual((await reapplyServes(both.deps)).map(({ state }) => state), ["present", "present"]);
  assert.deepEqual(serveCalls(both), [], "nothing is served again");
  const onlyTerminalGone = registered(serveConfig({ 9443: BOARD_ENTRY }));
  assert.deepEqual((await reapplyServes(onlyTerminalGone.deps)).map(({ service, state }) => `${service} ${state}`), ["ui present", "terminal reapplied"]);
  assert.deepEqual(serveCalls(onlyTerminalGone), ["tailscale serve --bg --https=9444 http://127.0.0.1:7400"]);
});

test("A11-279: a port another entry holds, or that is open to the internet, is reported and never replaced or removed", async () => {
  const other = registered(serveConfig({ 9443: { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } }, 9444: TERMINAL_ENTRY }));
  const [ui, terminal] = await reapplyServes(other.deps);
  assert.deepEqual([ui.state, terminal.state], ["foreign", "present"]);
  assert.match(ui.why ?? "", /port 9443 already serves http:\/\/127\.0\.0\.1:9999 on the tailnet/);
  assert.deepEqual(serveCalls(other), []);
  const open = registered(JSON.stringify({ Web: { "agents.tail1234.ts.net:9443": BOARD_ENTRY, "agents.tail1234.ts.net:9444": TERMINAL_ENTRY }, AllowFunnel: { "agents.tail1234.ts.net:9443": true } }));
  const [funnel] = await reapplyServes(open.deps);
  assert.match(funnel.why ?? "", /on Funnel, which makes it public/);
  assert.equal(funnel.state, "foreign");
  assert.deepEqual(serveCalls(open), []);
});

test("A11-279: a service `atomaut stop` stopped keeps its unit file and its serve stays off: it is not served again", async () => {
  const tailnet = registered(serveConfig({}), TERMINAL_TICKETS, {}, { running: false });
  assert.deepEqual(await reapplyServes(tailnet.deps), []);
  assert.deepEqual(tailnet.tailscale(), [], "and tailscale is not asked");
});

test("A11-279: a service that is not registered, and a host whose exposure serves nothing, are not checked", async () => {
  const unregistered = onTailnet(TERMINAL_TICKETS, { serve: serveConfig({}) });
  assert.deepEqual(await reapplyServes(unregistered.deps), []);
  assert.deepEqual(unregistered.tailscale(), [], "and tailscale is not asked");
  const local = registered(serveConfig({}), LOCAL_BLOCK);
  assert.deepEqual(await reapplyServes(local.deps), []);
  assert.deepEqual(local.tailscale(), []);
});

test("A11-279: a tailscale that is not running is a refused check for each service, with the sentence to act on, and nothing is served", async () => {
  const stopped = registered(serveConfig({}), TERMINAL_TICKETS, { status: done(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "agents.tail1234.ts.net." } })) });
  assert.deepEqual((await reapplyServes(stopped.deps)).map(({ state }) => state), ["refused", "refused"]);
  assert.match((await reapplyServes(stopped.deps))[0].why ?? "", /is not Running on this machine \(BackendState Stopped\)/);
  assert.deepEqual(serveCalls(stopped), []);
});

test("A11-279: a serve tailscale refuses is a refused check that says how to allow it, and a host file that cannot be read refuses the board's serve, and nothing is thrown", async () => {
  const denied = registered(serveConfig({}), TERMINAL_TICKETS, { put: { status: 1, stdout: "", stderr: "Access denied: serve config denied" } });
  const [refusedUi] = await reapplyServes(denied.deps);
  assert.equal(refusedUi.state, "refused");
  assert.match(refusedUi.why ?? "", /tailscale set --operator=alice/);
  const unreadable = registered(serveConfig({}));
  unreadable.files.set(join(unreadable.home, ".atomaut", "host.json"), "{ not json");
  assert.deepEqual((await reapplyServes(unreadable.deps)).map(({ service, state }) => `${service} ${state}`), ["ui refused"], "the terminal's unit cannot even be worked out from it, so it counts as not registered");
});

test("A11-478: serviceStateAsync reads what serviceState reads with its one call made asynchronously, and never calls the synchronous run", async () => {
  for (const probe of [["linux", "systemctl", "active\n", false], ["darwin", "launchctl", "state = running\n", false], ["darwin", "launchctl", "", true]] as const) await assertAsyncReadMatches(probe);
  const { deps: bare } = deps("linux");
  assert.equal(await serviceStateAsync("ui", bare, async () => assert.fail("a service with no unit file is not asked about")), "not-registered");
});
