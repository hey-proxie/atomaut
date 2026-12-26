/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, dependencies as dependencies } from "../fake-machine-fixture.ts";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import { report } from "../report.ts";

test("doctor tells a running service that does not answer, and names the log to read", async () => {
  const checks = byName(await diagnose(dependencies({ answers: async (port) => port !== 4800 })));
  assert.equal(checks["instance service"].ok, true);
  assert.equal(checks["instance answering"].ok, false);
  assert.equal(checks["ui answering"].ok, true);
  assert.match(report(Object.values(checks)), /FAIL {2}instance answering: nothing answers on http:\/\/127\.0\.0\.1:4800\n {6}fix: read the service's log/);
});

test("doctor asks each service's state by its own name, and a running instance answers", async () => {
  const asked: string[] = [];
  const checks = byName(await diagnose(dependencies({
    serviceState: (name) => { asked.push(name); return name === "instance" ? "running" : "not-registered"; },
  })));
  assert.deepEqual(asked, ["instance", "ui", "terminal", "herdr", "auto-update", "watchdog"]);
  assert.equal(checks["instance service"].ok, true);
  assert.equal(checks["instance answering"].ok, true);
});

test("a stopped ui does not hide behind a running instance, and a ui started by hand still answers", async () => {
  const checks = byName(await diagnose(dependencies({ serviceState: (name) => (name === "instance" ? "running" : "not-registered") })));
  assert.equal(checks["ui service"].ok, false);
  assert.equal(checks["ui service"].fix, "stop the one started by hand, then run `atomaut start ui`, so it starts at login and restarts after a crash");
  assert.equal(checks["ui answering"].ok, true, "it answers on its port, started by hand, and saying nothing answers would be false");
});

test("the reverse: an unregistered instance does not hide behind a running ui", async () => {
  const checks = byName(await diagnose(dependencies({ serviceState: (name) => (name === "ui" ? "running" : "not-registered") })));
  assert.equal(checks["instance service"].ok, false);
  assert.equal(checks["ui service"].ok, true);
  assert.equal(checks["ui answering"].ok, true);
});

test("a service neither registered nor answering is told to start, and its port is still asked", async () => {
  const asked: number[] = [];
  const checks = byName(await diagnose(dependencies({ serviceState: () => "not-registered", answers: async (port) => { asked.push(port); return false; } })));
  assert.deepEqual(asked, [4800, 4801]);
  assert.equal(checks["instance service"].fix, "run `atomaut start instance`");
  assert.equal(checks["instance answering"].ok, false);
  assert.match(checks["instance answering"].detail, /nothing answers on http:\/\/127\.0\.0\.1:4800/);
});

test("doctor reports a unit systemd loads as bad-setting, with the line it refused, and start as the fix", async () => {
  const reason = "systemd reads atomaut-instance.service as bad-setting: atomaut-instance.service:6: WorkingDirectory= path is not absolute";
  const checks = byName(await diagnose(dependencies({ unitProblem: (name) => (name === "instance" ? reason : null), serviceState: () => "stopped" })));
  assert.equal(checks["instance service"].ok, false);
  assert.equal(checks["instance service"].detail, reason);
  assert.equal(checks["instance service"].fix, "run `atomaut start instance`, which writes the unit again");
  assert.equal(checks["ui service"].ok, true);
});

test("HEY-280: doctor passes an auto-update service that is not registered when a person turned updates off", async () => {
  const row = byName(await diagnose(dependencies({ serviceState: (name) => (name === "auto-update" ? "not-registered" : "running"), updatesOff: () => true })))["auto-update service"];
  assert.deepEqual([row.ok, row.detail, row.repair], [true, "updates are off on purpose; `atomaut start auto-update` turns them on", undefined]);
});

test("doctor reports the auto-update service as registered or not", async () => {
  const registered = byName(await diagnose(dependencies()))["auto-update service"];
  assert.match(registered.detail, /every ten minutes/);
  const off = byName(await diagnose(dependencies({ serviceState: (name) => (name === "auto-update" ? "not-registered" : "running") })))["auto-update service"];
  assert.equal(off.ok, false);
  assert.equal(off.fix, "run `atomaut start auto-update`");
});
