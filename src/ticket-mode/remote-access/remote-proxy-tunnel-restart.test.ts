/**
 * The remote proxy tests of a tunnel that hung up: the tunnel is restarted and the request tried again, and a POST is never sent twice.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Connections } from "./connections.ts";
import type { Connection, Target } from "./connections.types.ts";
import { createLastKnown, lastKnownDirectory } from "./last-known.ts";
import { UnreachableError } from "./remote.ts";
import { proxy } from "./remote-proxy.ts";
import type { Forward, TerminalConfig } from "./remote-proxy.types.ts";
import { CANNOT_REACH_INSTANCE, fixed, flaky, overSsh, PERSONAL, TERMINAL } from "./remote-proxy-fixture.ts";
import type { SentRequest, SocketTarget } from "./remote-proxy-tunnel-restart.types.ts";

/** Connections whose one ssh connection's tunnel is `before` until it is restarted, then `after`, or fails to open again with `reopenFails`. */
function restartable(before: Target, after: Target, reopenFails: string | null = null) {
  const restarts: Target[] = [];
  const answered: Target[] = [];
  let current = before;
  const connections = {
    get: (name: string) => (name === PERSONAL.name ? PERSONAL : undefined),
    reach: async () => current,
    restart: async (_name: string, failed: Target) => {
      restarts.push(failed);
      if (reopenFails !== null) throw new UnreachableError(reopenFails);
      current = after;
      return after;
    },
    answered: (_name: string, target: Target) => { answered.push(target); },
    forget: () => {},
    close: () => {},
  } as Connections;
  return { connections, restarts, answered };
}

/** The body a forward answers with when none is given. */
const NO_ENTRIES = { entries: [] };

/** A forward that fails with `error` on the tunnel at `dead`'s socket, and answers `body` on any other, recording each request and where it went. */
function deadOn(dead: Target, error: Error, body: unknown = NO_ENTRIES) {
  const sent: SentRequest[] = [];
  const forward: Forward = async (target, request) => {
    const socket = (target.address as SocketTarget).socket;
    sent.push({ socket, method: request.method, path: request.path });
    if (target === dead) throw error;
    return { status: 200, body: JSON.stringify(body) };
  };
  return { forward, sent };
}

const hungUp = () => Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });

test("A11-270: a GET whose tunnel hung up restarts the tunnel and is answered from a second try on the new one", async () => {
  const before = overSsh("/old.sock");
  const after = overSsh("/new.sock");
  const { connections, restarts, answered } = restartable(before, after);
  const instance = deadOn(before, hungUp());
  assert.deepEqual(await proxy(connections, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: instance.forward }), [200, { entries: [] }]);
  assert.deepEqual(restarts, [before], "the tunnel the request failed on is the one restarted");
  assert.deepEqual(instance.sent.map((s) => s.socket), ["/old.sock", "/new.sock"]);
  assert.deepEqual(answered, [after], "the new tunnel is told it works");
});

test("A11-270: any answer from the instance tells its tunnel it works, and a request that fails tells it nothing", async () => {
  const assertAnswerCounted = async (status: number, body: string) => {
    const up = fixed(overSsh("/s"));
    await proxy(up.remotes, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: async () => ({ status, body }) });
    assert.equal(up.counts.answered, 1, String(status));
  };
  for (const [status, body] of [[200, "{}"], [500, "{\"error\":\"x\"}"], [401, "{}"]] as const) await assertAnswerCounted(status, body);
  const down = fixed(overSsh("/s"));
  const failing = flaky([]);
  failing.state.down = true;
  await proxy(down.remotes, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: failing.forward });
  assert.equal(down.counts.answered, 0);
});

test("A11-270: the configuration read on a restarted tunnel gives the terminal address through the new tunnel", async () => {
  const before = overSsh("/old.sock", 50_001);
  const after = overSsh("/new.sock", 50_009);
  const { connections } = restartable(before, after);
  const instance = deadOn(before, hungUp(), { terminal: TERMINAL });
  const [, config] = await proxy(connections, "personal", { request: { method: "GET", path: "/api/config", body: null }, forward: instance.forward });
  assert.equal((config as TerminalConfig).terminal, "http://127.0.0.1:50009/?ws={workspace}&pane={pane}&view=terminal");
});

test("A11-270: a POST whose tunnel hung up restarts the tunnel but is never sent twice, as it may have arrived", async () => {
  const before = overSsh("/old.sock");
  const { connections, restarts } = restartable(before, overSsh("/new.sock"));
  const instance = deadOn(before, hungUp());
  assert.deepEqual(await proxy(connections, "personal", { request: { method: "POST", path: "/api/paused", body: "{}" }, forward: instance.forward }),
    [502, { error: CANNOT_REACH_INSTANCE }], "answered as today");
  assert.deepEqual(instance.sent, [{ socket: "/old.sock", method: "POST", path: "/api/paused" }]);
  assert.equal(restarts.length, 1, "the next request finds a new tunnel");
});

test("A11-270: each way a tunnel's socket is found dead restarts it, and a slow instance or an answer too big does not", async () => {
  const lost = [hungUp(), Object.assign(new Error("connect ECONNREFUSED /s/board.sock"), { code: "ECONNREFUSED" }),
    Object.assign(new Error("connect ENOENT /s/board.sock"), { code: "ENOENT" }), Object.assign(new Error("write EPIPE"), { code: "EPIPE" })];
  const assertRestartedAfter = async (error: Error) => {
    const before = overSsh("/old.sock");
    const { connections, restarts } = restartable(before, overSsh("/new.sock"));
    const [answered] = await proxy(connections, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: deadOn(before, error).forward });
    assert.equal(answered, 200, error.message);
    assert.equal(restarts.length, 1, error.message);
  };
  const assertNotRestartedFor = async (error: Error) => {
    const before = overSsh("/old.sock");
    const { connections, restarts } = restartable(before, overSsh("/new.sock"));
    const [status, answer] = await proxy(connections, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: deadOn(before, error).forward });
    assert.deepEqual([status, answer], [502, { error: `cannot reach personal's instance over SSH: ${error.message}. Is atomaut ticket:serve running there?` }]);
    assert.equal(restarts.length, 0, error.message);
  };
  for (const error of lost) await assertRestartedAfter(error);
  for (const error of [new Error("no answer within 30 seconds"), new Error("an answer over 8388608 bytes")]) await assertNotRestartedFor(error);
});

test("A11-270: a GET whose second try fails too, or whose tunnel cannot be opened again, is answered as today with its last known read", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")), { now: () => Date.parse("2026-10-25T10:00:00.000Z") });
  const request = { method: "GET", path: "/api/tickets", body: null };
  const kept = { value: [{ key: "A11-1" }], readAt: "2026-10-25T10:00:00.000Z" };
  await proxy(fixed(overSsh("/s")).remotes, "personal", { request, forward: flaky(kept.value).forward, lastKnown: store });
  const still = fixed(overSsh("/s"));
  const down = flaky([]);
  down.state.down = true;
  assert.deepEqual(await proxy(still.remotes, "personal", { request, forward: down.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE, lastKnown: kept }]);
  assert.equal(still.counts.restarted, 1, "one restart, one second try");
  const before = overSsh("/old.sock");
  const { connections } = restartable(before, overSsh("/new.sock"), "ssh: connect to host agents port 22: Connection refused");
  const forward = deadOn(before, hungUp()).forward;
  assert.deepEqual(await proxy(connections, "personal", { request, forward, lastKnown: store }),
    [502, { error: "cannot reach personal over SSH: ssh: connect to host agents port 22: Connection refused", lastKnown: kept }]);
});

/** Asserts that a request to `connection`, whose tunnel is down, is answered as a failure and the tunnel is not restarted. */
async function assertNotRestarted(connection: Connection): Promise<void> {
  const here = fixed(overSsh("/s"), connection);
  const down = flaky([]);
  down.state.down = true;
  const [status] = await proxy(here.remotes, "personal", { request: { method: "GET", path: "/api/queue", body: null }, forward: down.forward });
  assert.equal(status, 502);
  assert.equal(here.counts.restarted, 0, connection.kind);
}

test("A11-270: a local or https connection whose request hangs up is not restarted, as it has no tunnel", async () => {
  for (const connection of [{ name: "personal", kind: "local" }, { name: "personal", kind: "https", origin: "https://agents.example.com", keyFile: "/k" }] as Connection[]) await assertNotRestarted(connection);
});
