/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { TERMINAL, byName, dependencies, recordingSeams, CODEX_HOME } from "../fake-machine-fixture.ts";
import { test } from "node:test";
import { diagnose } from "../diagnose.ts";
import assert from "node:assert/strict";
import { temporaryDirectoryForFile } from "../../../lib/temporary-fixture.ts";
import { join } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { repairAll } from "../doctor-repair.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";

const checksOf = async (over: Partial<DoctorDependencies> = {}) => byName(await diagnose(dependencies(over)));

/** A host file as an install from before A11-144 wrote it: each concern's loose keys, no provider block. */
const OLD_HOST = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { port: 4800, uiPort: 4801, linearKey: { keychain: "agent-org-linear" }, terminal: TERMINAL } });

test("A11-144: a host file that still reads an old key fails one row per key, each naming its place and `doctor --fix`, and the rest stays as it was", async () => {
  const checks = await checksOf({ readFile: () => OLD_HOST });
  assert.deepEqual(checks["alias tickets.linearKey"], {
    name: "alias tickets.linearKey", ok: false, detail: "tickets.linearKey is read as an alias; its place is tickets.providers.tracker.key", fix: "atomaut doctor --fix",
  });
  assert.match(checks["alias tickets.port"].detail, /its place is tickets\.providers\.exposure\.port$/);
  assert.match(checks["alias tickets.terminal"].detail, /its place is tickets\.providers\.exposure\.terminal$/);
  assert.equal(checks["tracker key"].ok, true, "the tracker's key still reads through its alias");
  assert.equal(checks["ticket label"].ok, false, "A11-500: a host file from before A11-476 names no ticket label, so `file_ticket` refuses every ticket");
  assert.match(checks["tracker (linear)"].detail, /^from aliases \(tickets\.linearKey\)/);
});

test("A11-144: a provider row says where its settings came from, and a block a host file leaves out takes its default, which doctor says", async () => {
  const checks = await checksOf({ readFile: () => JSON.stringify({ clones: { netbox: "/src/netbox" } }) });
  assert.match(checks["tracker (linear)"].detail, /^no block: the default, linear, with the Keychain service agent-org-linear, applies/);
  assert.match(checks["exposure (local)"].detail, /^no block: the default, local, on loopback with ports 4747 and 4748, applies/);
  assert.match(checks["publisher (none)"].detail, /no block: the default, none, which publishes nothing, applies/);
  assert.deepEqual(Object.keys(checks).filter((name) => name.startsWith("alias ")), [], "no old key is read, so no alias row");
});

test("A11-500: a host file the reader refuses for another reason, with no old key, is not said to be repaired", async () => {
  const directory = temporaryDirectoryForFile("doctor-host-nothing-");
  const path = join(directory, "host.json");
  writeFileSync(path, "{}\n");
  const { seams } = recordingSeams();
  const lines = await repairAll(await diagnose(dependencies({ env: { ATOMAUT_HOST: path, HOME: "/home/me", CODEX_HOME }, readFile: (file) => readFileSync(file, "utf8"), repairs: seams })), { context: "doctor", dryRun: false, runsLive: () => false });
  const hostLine = lines.find((line) => line.includes("host file:")) ?? "";
  assert.match(hostLine, /^could not repair host file: .*nothing is written/, lines.join("\n"));
  assert.equal(readFileSync(path, "utf8"), "{}\n", "the file is left as it was");
});

test("A11-500: a host file the reader refuses still carries the old keys' move, as --fix always ran it", async () => {
  const { seams } = recordingSeams();
  const checks = byName(await diagnose(dependencies({ readFile: () => "{ not json", repairs: seams })));
  assert.equal(checks["host file"].ok, false);
  assert.equal(checks["host file"].repair?.says, "move the old keys into tickets.providers, keeping the old host file beside it");
});
