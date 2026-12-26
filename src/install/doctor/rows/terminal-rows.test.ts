/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, dependencies as dependencies } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";

test("doctor fails a missing tickets.terminal, a terminal not registered, and one that does not answer /api/health", async () => {
  const host = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { linearKey: { keychain: "agent-org-linear" } } });
  const checks = byName(await diagnose(dependencies({
    readFile: () => host, healthy: async () => false, serviceState: (name) => (name === "terminal" ? "not-registered" : "running"),
  })));
  assert.equal(checks["terminal address"].ok, false);
  assert.match(checks["terminal address"].fix ?? "", /atomaut onboard/);
  assert.equal(checks["terminal service"].ok, false);
  assert.match(checks["terminal service"].fix ?? "", /^run `atomaut start terminal`; if it refuses, run `atomaut onboard`/);
  assert.equal(checks["terminal answering"].ok, false);
  assert.match(checks["terminal answering"].detail, /http:\/\/127\.0\.0\.1:7318\/api\/health/);
});

/** A host file whose tickets name the terminal address `terminal`. */
const hostWithTerminal = (terminal: string) => JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { linearKey: { keychain: "agent-org-linear" }, terminal } });

test("doctor asks the health route on the port tickets.terminal names, and leaves a terminal served elsewhere to that machine", async () => {
  const asked: number[] = [];
  const own = byName(await diagnose(dependencies({ readFile: () => hostWithTerminal("http://localhost:7400/?pane={pane}"), healthy: async (port) => { asked.push(port); return true; } })));
  assert.deepEqual(asked, [7400]);
  assert.equal(own["terminal answering"].ok, true);
  const elsewhere = await diagnose(dependencies({ readFile: () => hostWithTerminal("https://agents.example.ts.net/?pane={pane}"), healthy: async () => false }));
  const names = new Set(elsewhere.map((check) => check.name));
  assert.ok(names.has("terminal address") && !names.has("terminal answering"));
  assert.equal(byName(elsewhere)["terminal address"].ok, true);
});
