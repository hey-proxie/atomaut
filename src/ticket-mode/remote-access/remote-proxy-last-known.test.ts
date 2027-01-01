/**
 * The last known reads of the remote proxy tests: an SSH read kept and answered when its instance cannot be reached, and what is never kept.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Connection } from "./connections.types.ts";
import { createLastKnown, lastKnownDirectory } from "./last-known.ts";
import { isPassedOn, proxy } from "./remote-proxy.ts";
import type { ErrorAnswer, Forward, LastKnownAnswer } from "./remote-proxy.types.ts";
import { CANNOT_REACH_INSTANCE, fixed, flaky, overSsh, PERSONAL, TERMINAL } from "./remote-proxy-fixture.ts";
import type { KeptConfigAnswer } from "./remote-proxy-last-known.types.ts";

/** A forward that answers as a refused key. */
const refusing: Forward = async () => ({ status: 401, body: "{}" });

/** A forward that answers with what is not JSON. */
const garbling: Forward = async () => ({ status: 200, body: "<html>" });

test("A11-195: an SSH connection's good read is kept, and each of the three ways it cannot be reached answers its sentence with that read and when it was read", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")), { now: () => Date.parse("2026-10-24T10:00:00.000Z") });
  const tickets = [{ key: "A11-1", title: "one" }];
  const up = fixed(overSsh("/s"));
  const instance = flaky(tickets);
  const request = { method: "GET", path: "/api/tickets", body: null };
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [200, tickets], "a good read is answered as it was");
  const kept = { value: tickets, readAt: "2026-10-24T10:00:00.000Z" };
  instance.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE, lastKnown: kept }], "the instance does not answer");
  const [, keyRefused] = await proxy(up.remotes, "personal", { request, forward: refusing, lastKnown: store });
  assert.match((keyRefused as ErrorAnswer).error, /^cannot reach personal over SSH: its instance refused the key/);
  assert.deepEqual((keyRefused as LastKnownAnswer).lastKnown, kept, "the key is refused");
  const down = fixed("agents: Permission denied (publickey).");
  assert.deepEqual(await proxy(down.remotes, "personal", { request, forward: instance.forward, lastKnown: store }),
    [502, { error: "cannot reach personal over SSH: agents: Permission denied (publickey).", lastKnown: kept }], "the tunnel does not open");
});

test("A11-195: a path nothing was read from has no last known, and a read with a query is never kept", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const up = fixed(overSsh("/s"));
  const instance = flaky([]);
  await proxy(up.remotes, "personal", { request: { method: "GET", path: "/api/tickets", body: null }, forward: instance.forward, lastKnown: store });
  await proxy(up.remotes, "personal", { request: { method: "GET", path: "/api/tickets?assignee=me&after=2", body: null }, forward: instance.forward, lastKnown: store });
  instance.state.down = true;
  for (const path of ["/api/tickets?assignee=me&after=2", "/api/queue"]) {
    assert.deepEqual(await proxy(up.remotes, "personal", { request: { method: "GET", path, body: null }, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }], path);
  }
});

test("A11-282: an SSH connection's health is passed on but never kept, since it changes on every read and is polled", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const up = fixed(overSsh("/s"));
  const instance = flaky({ loop: { board: { p99Ms: 4 } } });
  const request = { method: "GET", path: "/api/health", body: null };
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [200, { loop: { board: { p99Ms: 4 } } }]);
  instance.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }]);
});

test("HEY-636: an SSH connection's scorecard is passed on but never kept, since its period ends as it is read", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const up = fixed(overSsh("/s"));
  const instance = flaky({ since: 1 });
  const request = { method: "GET", path: "/api/retro", body: null };
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [200, { since: 1 }]);
  instance.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }]);
});

test("A11-270: one run's full read is passed on as a GET only, and never kept as last known, so a path for each run does not push the pages' own out", async () => {
  assert.equal(isPassedOn("GET", "/api/queue/A11-270"), true);
  assert.equal(isPassedOn("POST", "/api/queue/A11-270"), false, "the path alone is no write");
  for (const path of ["/api/queue/", "/api/queue/A11-270/", "/api/queue/A11-270/extra", "/api/queue/../config"]) assert.equal(isPassedOn("GET", path), false, path);
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const up = fixed(overSsh("/s"));
  const instance = flaky({ entry: { ticket: { key: "A11-270" } }, runLog: [] });
  const run = { method: "GET", path: "/api/queue/A11-270", body: null };
  assert.deepEqual(await proxy(up.remotes, "personal", { request: run, forward: instance.forward, lastKnown: store }), [200, { entry: { ticket: { key: "A11-270" } }, runLog: [] }]);
  instance.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request: run, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }], "nothing was kept for the run");
});

test("A11-195: a local or https connection, a POST, a refusal and a body that is not JSON are neither kept nor recalled", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const read = { method: "GET", path: "/api/tickets", body: null };
  const assertNoLastKnown = async (connection: Connection) => {
    const here = fixed(overSsh("/s"), connection);
    const instance = flaky([{ key: "A11-1" }]);
    const [answered] = await proxy(here.remotes, "personal", { request: read, forward: instance.forward, lastKnown: store });
    assert.equal(answered, 200);
    instance.state.down = true;
    const [status, answer] = await proxy(here.remotes, "personal", { request: read, forward: instance.forward, lastKnown: store });
    assert.equal(status, 502);
    assert.deepEqual(Object.keys(answer as object), ["error"], `${connection.kind} has no last known`);
  };
  for (const connection of [{ name: "personal", kind: "local" }, { name: "personal", kind: "https", origin: "https://agents.example.com", keyFile: "/k" }] as Connection[]) await assertNoLastKnown(connection);
  const up = fixed(overSsh("/s"));
  const posted = flaky({ entries: [] });
  await proxy(up.remotes, "personal", { request: { method: "POST", path: "/api/paused", body: "{}" }, forward: posted.forward, lastKnown: store });
  const refusing = flaky({ error: "no" }, 500);
  await proxy(up.remotes, "personal", { request: read, forward: refusing.forward, lastKnown: store });
  assert.deepEqual(await proxy(up.remotes, "personal", { request: read, forward: garbling, lastKnown: store }), [502, { error: "personal's instance answered with something that is not JSON" }]);
  posted.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request: read, forward: posted.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }], "nothing was kept from any of them");
  assert.deepEqual(await proxy(up.remotes, "personal", { request: { method: "POST", path: "/api/paused", body: "{}" }, forward: posted.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }], "a POST is never answered with a read");
});

test("A11-195: without a store the answers are as they were", async () => {
  const up = fixed(overSsh("/s"));
  const instance = flaky([]);
  const request = { method: "GET", path: "/api/tickets", body: null };
  await proxy(up.remotes, "personal", { request, forward: instance.forward });
  instance.state.down = true;
  assert.deepEqual(await proxy(up.remotes, "personal", { request, forward: instance.forward }), [502, { error: CANNOT_REACH_INSTANCE }]);
});

test("A11-195: the configuration is kept as the page was given it, with the terminal address through the tunnel", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const up = fixed(overSsh("/s", 50_002));
  const instance = flaky({ terminal: TERMINAL, max: 2 });
  const request = { method: "GET", path: "/api/config", body: null };
  await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store });
  instance.state.down = true;
  const [, down] = await proxy(up.remotes, "personal", { request, forward: instance.forward, lastKnown: store });
  assert.equal((down as KeptConfigAnswer).lastKnown.value.terminal, "http://127.0.0.1:50002/?ws={workspace}&pane={pane}&view=terminal");
});

test("A11-195: a connection pointed at another ssh target is not answered with the old target's last read", async () => {
  const store = createLastKnown(lastKnownDirectory(temporaryDirectory("proxy-last-known-")));
  const instance = flaky([{ key: "A11-1" }]);
  const request = { method: "GET", path: "/api/tickets", body: null };
  await proxy(fixed(overSsh("/s")).remotes, "personal", { request, forward: instance.forward, lastKnown: store });
  instance.state.down = true;
  const repointed = fixed(overSsh("/s"), { ...PERSONAL, ssh: "me@elsewhere" });
  assert.deepEqual(await proxy(repointed.remotes, "personal", { request, forward: instance.forward, lastKnown: store }), [502, { error: CANNOT_REACH_INSTANCE }]);
});
