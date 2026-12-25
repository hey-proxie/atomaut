/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { HOST, byName, dependencies } from "../fake-machine-fixture.ts";
import { test } from "node:test";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

const hostWithPreflight = (preflight: unknown) => JSON.stringify({ ...JSON.parse(HOST), tickets: { ...JSON.parse(HOST).tickets, preflight } });

test("doctor runs each preflight command and reports a pass and a failure, naming the command and what it printed", async () => {
  const checks = await checksOf({
    readFile: () => hostWithPreflight([{ name: "fontawesome login", run: "login-ok" }, { name: "disk", run: "disk-full" }]),
    preflight: async (command) => (command === "login-ok" ? { status: 0, timedOut: false, output: "" } : { status: 1, timedOut: false, output: "only 2 GB free\nmore" }),
  });
  assert.equal(checks["preflight fontawesome login"].ok, true);
  const disk = checks["preflight disk"];
  assert.equal(disk.ok, false);
  assert.equal(disk.detail, "only 2 GB free");
  assert.match(disk.fix ?? "", /starts no run while it fails/);
});

test("doctor says nothing of preflight on a host that names none, and runs nothing", async () => {
  let isRan = false;
  const checks = await diagnose(dependencies({ preflight: async () => { isRan = true; return { status: 1, timedOut: false, output: "" }; } }));
  assert.equal(checks.some((c) => c.name.startsWith("preflight")), false);
  assert.equal(isRan, false);
});
