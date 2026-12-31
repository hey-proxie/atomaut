import assert from "node:assert/strict";
import { test } from "node:test";

import type { CommandResult } from "../event-tunnel.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { EventTunnelFailureError } from "./failure.ts";
import { changeFunnel, changeTunnel, isPathServed, READY_POLL_MS, READY_WAIT_MS } from "./funnel.ts";

const PUBLIC_URL = "https://agents.example.ts.net/webhook";
const MOUNT = { publicUrl: PUBLIC_URL, port: 8787 };
const NAME = "agents.example.ts.net";

/** An exposure that serves the receiver at its funnel path, open to the internet, and the trace pages on 8443 (which are not the receiver's). */
function serving() {
  const exposure = createFakeExposure({ name: NAME });
  exposure.serve(443, 8787, { path: "/webhook", funnel: true });
  exposure.serve(8443, 8788);
  exposure.calls.length = 0;
  return exposure;
}

test("#5197: the path counts as served only when the exposure holds the loopback port at it AND has the port open to the internet", () => {
  assert.equal(isPathServed(serving(), MOUNT), true, "POSITIVE CONTROL: the whole shape reads as served, so each refusal below is its own field's doing");
  const pagesOnly = createFakeExposure({ name: NAME });
  pagesOnly.serve(8443, 8788);
  assert.equal(isPathServed(pagesOnly, MOUNT), false, "the trace pages alone are not the receiver");
  assert.equal(isPathServed(createFakeExposure({ name: NAME }), MOUNT), false, "nothing served");
  const tailnetOnly = createFakeExposure({ name: NAME });
  tailnetOnly.serve(443, 8787, { path: "/webhook" });
  assert.equal(isPathServed(tailnetOnly, MOUNT), false, "proxied but tailnet-only is NOT exposed to GitHub");
  assert.equal(isPathServed(serving(), { ...MOUNT, port: 9100 }), false, "a different loopback port is a different mount");
  assert.equal(isPathServed(serving(), { ...MOUNT, publicUrl: "https://agents.example.ts.net/other" }), false, "a different path is a different mount");
  assert.equal(isPathServed(createFakeExposure(), MOUNT), false, "an exposure that serves nothing holds nothing");
});

test("#5197: `up` and `down` read first and change nothing when the path is already as asked, and read after and refuse when it is not", () => {
  const harness = (exposure: ReturnType<typeof createFakeExposure>) => {
    const out: string[] = [];
    return { out, deps: { out: (line: string) => { out.push(line); }, exposure } };
  };
  const unchanged = harness(serving());
  changeFunnel("up", MOUNT, unchanged.deps);
  assert.deepEqual(unchanged.deps.exposure.calls, [], "already served: the exposure is NOT asked to serve, so a path mounted once by root keeps the unit active as the agent");
  assert.match(unchanged.out.join("\n"), /already served/);

  const empty = createFakeExposure({ name: NAME });
  const mounted = harness(empty);
  changeFunnel("up", MOUNT, mounted.deps);
  assert.deepEqual(empty.calls, ["serve 443/webhook funnel"], "POSITIVE CONTROL: not served, so `up` asks for exactly the one scoped path, open to the internet");
  assert.equal(isPathServed(empty, MOUNT), true);

  const ignoring = createFakeExposure({ name: NAME });
  const refusedAfter = harness(Object.assign(ignoring, { serve: (): CommandResult => ({ status: 0, stdout: "", stderr: "" }) }));
  assert.throws(() => changeFunnel("up", MOUNT, refusedAfter.deps), /is still NOT served/, "a command that returned and left the path unmounted is a failure, not a success");

  const cannot = createFakeExposure({ name: NAME });
  const refusing = harness(Object.assign(cannot, { serve: () => ({ status: 1, stdout: "", stderr: "401 Unauthorized", refusal: "401 Unauthorized" }) }));
  assert.throws(() => changeFunnel("up", MOUNT, refusing.deps), /the exposure could not serve \/webhook: 401 Unauthorized/, "the exposure's refusal reaches the unit's journal and is not swallowed");

  const gone = harness(createFakeExposure({ name: NAME }));
  changeFunnel("down", MOUNT, gone.deps);
  assert.deepEqual(gone.deps.exposure.calls, [], "already off: `down` asks for nothing");

  const removed = harness(serving());
  changeFunnel("down", MOUNT, removed.deps);
  assert.deepEqual(removed.deps.exposure.calls, ["unserve 443/webhook"]);
  assert.equal(isPathServed(removed.deps.exposure, MOUNT), false);
  assert.deepEqual(removed.deps.exposure.served(), [`${NAME}:8443`], "and the trace pages are left alone");

  const stillPublic = serving();
  assert.throws(() => changeFunnel("down", MOUNT, harness(Object.assign(stillPublic, { unserve: () => ({ status: 0, stdout: "", stderr: "" }) })).deps), /is still served/, "a stop that left the path public says so rather than reporting the unit down over it");
});

test("#5197: under an exposure that serves nothing (`local`), `up` is refused by name and `down` finds nothing to remove", async () => {
  const local = createFakeExposure();
  const out: string[] = [];
  assert.throws(() => changeFunnel("up", MOUNT, { out: (line) => { out.push(line); }, exposure: local }),
    (error: unknown) => error instanceof EventTunnelFailureError && error.message === "event-tunnel: the events tunnel needs an exposure that serves to the internet: fake exposure: serve 443: this exposure serves on loopback only");
  changeFunnel("down", MOUNT, { out: (line) => { out.push(line); }, exposure: local });
  assert.match(out.join("\n"), /\/webhook is already off as far as this exposure can tell \(it serves on loopback only: a path an earlier exposure opened is that exposure's to remove\): nothing to change/,
    "and says it cannot tell, rather than that the path is off, since a Funnel path a tailscale exposure opened stays public until it is removed");
});

/**
 * An exposure that serves the funnel path like the fake, and says it is not ready for its first `notReady` looks. `looks` counts the looks; `order` is what it was asked, in order.
 * @param notReady how many looks say the exposure is not ready
 */
function readyAfter(notReady: number) {
  const exposure = createFakeExposure({ name: NAME });
  const order: string[] = [];
  let looks = 0;
  const wrapped = {
    ...exposure,
    readiness: () => { looks += 1; order.push("readiness"); return looks > notReady ? null : "Tailscale is Stopped, not Running"; },
    serve: (...commandArguments: Parameters<typeof exposure.serve>) => { order.push("serve"); return exposure.serve(...commandArguments); },
    unserve: (...commandArguments: Parameters<typeof exposure.unserve>) => { order.push("unserve"); return exposure.unserve(...commandArguments); },
  };
  return { wrapped, order, looks: () => looks };
}

const noSleep = () => {
  const slept: number[] = [];
  return { slept, sleep: async (ms: number) => { slept.push(ms); } };
};

test("A11-279: `up` waits for the exposure to be ready and serves only after it is, looking every few seconds", async () => {
  const { wrapped, order } = readyAfter(2);
  const { slept, sleep } = noSleep();
  const out: string[] = [];
  await changeTunnel("up", MOUNT, { out: (line) => { out.push(line); }, sleep, exposure: wrapped, env: {} });
  assert.deepEqual(order.slice(0, 3), ["readiness", "readiness", "readiness"], "it looked until the exposure was ready");
  assert.equal(order.indexOf("serve"), 3, "and served only after the look that said it was ready");
  assert.deepEqual(slept, [READY_POLL_MS, READY_POLL_MS]);
  assert.match(out[0], /^the exposure is not ready \(Tailscale is Stopped, not Running\): waiting up to 45 s$/);
  assert.equal(wrapped.portState(443, 8787, { path: "/webhook" }).kind, "ours", "and the path is served");
});

test("A11-279: an exposure that is ready at once is served without a wait", async () => {
  const { wrapped, order } = readyAfter(0);
  const { slept, sleep } = noSleep();
  await changeTunnel("up", MOUNT, { out: () => undefined, sleep, exposure: wrapped, env: {} });
  assert.deepEqual([slept, order[0], order.includes("serve")], [[], "readiness", true]);
});

test("A11-279: an exposure that is never ready fails `up` after the wait, naming why, and serves nothing: the unit's restart tries again", async () => {
  const { wrapped, order, looks } = readyAfter(Number.MAX_SAFE_INTEGER);
  const { slept, sleep } = noSleep();
  await assert.rejects(changeTunnel("up", MOUNT, { out: () => undefined, sleep, exposure: wrapped, env: {} }),
    (error: unknown) => error instanceof EventTunnelFailureError && error.message === "event-tunnel: the exposure was not ready after 45 s: Tailscale is Stopped, not Running");
  assert.equal(order.includes("serve"), false);
  assert.equal(slept.reduce((sum, ms) => sum + ms, 0), READY_WAIT_MS, "it waited the whole bound and no longer");
  assert.equal(looks(), READY_WAIT_MS / READY_POLL_MS + 1);
  assert.ok(READY_WAIT_MS < 60_000, "inside the unit's TimeoutStartSec, so the failure is the tunnel's and not systemd's timeout");
});

test("A11-279: `down` does not wait for the exposure: a stop at shutdown is not held up by a tailscale that is already gone", async () => {
  const { wrapped, order } = readyAfter(Number.MAX_SAFE_INTEGER);
  const { slept, sleep } = noSleep();
  await changeTunnel("down", MOUNT, { out: () => undefined, sleep, exposure: wrapped, env: {} });
  assert.deepEqual([slept, order.includes("readiness")], [[], false]);
});

test("A11-279: a host whose exposure serves nothing to the internet is refused before any wait, naming the host files read", async () => {
  const home = temporaryDirectory("tunnel-home-");
  const local = createFakeExposure();
  const { slept, sleep } = noSleep();
  const refusal = (environment: NodeJS.ProcessEnv) => changeTunnel("up", MOUNT, { out: () => undefined, sleep, exposure: local, env: environment, home });
  await assert.rejects(refusal({ ATOMAUT_HOST: "/work/project/.agent-org/host.json", ATOMAUT_HOME: home }),
    (error: unknown) => error instanceof EventTunnelFailureError && error.message.startsWith("event-tunnel: the events tunnel needs an exposure that serves to the internet: /work/project/.agent-org/host.json and the instance's ")
      && error.message.includes(`${home}/host.json name no exposure but local, which serves on loopback only`));
  await assert.rejects(refusal({ ATOMAUT_HOME: home }), (error: unknown) => error instanceof EventTunnelFailureError && error.message.includes(`serves to the internet: ${home}/host.json name no exposure`) && !error.message.includes("and the instance's"));
  assert.deepEqual(slept, [], "nothing was waited for");
});
