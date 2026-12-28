/**
 * The real seams a plugin is given, on real programs: what one that runs answers, one that cannot start, and the environment each runs in.
 */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { realExec, realMode, realPluginDependencies } from "./active.ts";
import type { ProbeCheck } from "./active.types.ts";
import { fakePluginDependencies } from "./fakes/dependencies.ts";

test("the real seams: a program that runs answers its status and output, one that cannot start answers no status, and a file's mode is its permission bits", () => {
  const ran = realExec("node", ["--version"]);
  assert.deepEqual([ran.status, /^v\d+\./.test(ran.stdout)], [0, true]);
  const absent = realExec("agent-org-no-such-program", []);
  assert.equal(absent.status, null);
  assert.match(absent.stderr, /ENOENT/, "a program that cannot start says why, as the runner onboard used to");
  const directory = temporaryDirectory("active-");
  const file = join(directory, "k");
  writeFileSync(file, "secret");
  chmodSync(file, 0o600);
  assert.equal(realMode(file), 0o600);
  assert.equal(realMode(join(directory, "absent")), null);
  const dependencies = realPluginDependencies({ reviewing: fakePluginDependencies().reviewing, env: { A: "b" }, stateDir: directory, pick: "assigned" });
  assert.deepEqual([dependencies.env, dependencies.stateDir, dependencies.pick, dependencies.readFile(file), dependencies.clones], [{ A: "b" }, directory, "assigned", "secret", {}]);
  assert.deepEqual(realPluginDependencies({ reviewing: fakePluginDependencies().reviewing, env: {}, stateDir: directory, pick: "assigned", clones: { netbox: "/src/netbox" } }).clones, { netbox: "/src/netbox" });
});

test("A11-160: a program runs with the environment it is given laid over this process's, for that run only, and a long answer is not cut off as a failure", () => {
  const seen = realExec("node", ["-e", "process.stdout.write(process.env.ATOMAUT_EXEC_PROBE ?? 'unset')"], { env: { ATOMAUT_EXEC_PROBE: "set-for-the-run" } });
  assert.deepEqual([seen.status, seen.stdout], [0, "set-for-the-run"]);
  assert.equal(process.env.ATOMAUT_EXEC_PROBE, undefined, "this process's environment is untouched");
  assert.equal(realExec("node", ["-e", "process.stdout.write(process.env.ATOMAUT_EXEC_PROBE ?? 'unset')"]).stdout, "unset");
  const long = realExec("node", ["-e", "process.stdout.write('x'.repeat(5 * 1024 * 1024))"]);
  assert.deepEqual([long.status, long.stdout.length], [0, 5 * 1024 * 1024], "five megabytes is more than the default buffer of one, and a listing that long is an answer");
});

const PROBE_VARIABLES = ["ATOMAUT_EXEC_GONE", "ATOMAUT_EXEC_KEPT"];

test("A11-160 (step 5): the variables a program is told to run without are taken off its environment for that run, and only those", () => {
  const probe = ["-e", "process.stdout.write(`${process.env.ATOMAUT_EXEC_GONE ?? 'unset'}/${process.env.ATOMAUT_EXEC_KEPT ?? 'unset'}`)"];
  withBothPresent(() => {
    assert.equal(realExec("node", probe, { withoutEnv: ["ATOMAUT_EXEC_GONE"] }).stdout, "unset/present", "the merge queue's gh runs without the git variables a hook sets, and with the rest");
    assert.equal(realExec("node", probe).stdout, "present/present", "and a run that names none keeps them all");
    assert.equal(process.env.ATOMAUT_EXEC_GONE, "present", "this process's environment is untouched");
  });
});

/**
 * Runs `check` with both probe variables set in this process, and takes them away again.
 * @param check the code to run while both are set
 */
function withBothPresent(check: ProbeCheck): void {
  try {
    for (const name of PROBE_VARIABLES) process.env[name] = "present";
    check();
  } finally {
    for (const name of PROBE_VARIABLES) Reflect.deleteProperty(process.env, name);
  }
}
