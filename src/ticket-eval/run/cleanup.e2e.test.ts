/**
 * A run that is cancelled, and one that is killed, leave no process and no folder: the first removes them itself, the second is cleaned up by the next `atomaut eval` command.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { leftIn, NO_SANDBOX, runWorld, writeCase } from "./run.test.support.ts";
import type { Condition, RunWorld, Started } from "./run.test.support.types.ts";
import type { LiveRecord } from "./run.types.ts";

const skip = NO_SANDBOX;
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Starts, in `world`, `atomaut eval run` with a builder that never ends, and resolves once that builder is running. */
async function startedRun(world: RunWorld) {
  writeCase(world, { key: "ABC-1" });
  mkdirSync(world.stateDir, { recursive: true });
  const hostFile = join(world.root, "host.json");
  writeFileSync(hostFile, JSON.stringify({ clones: { widgets: world.target.repository }, stateDir: world.stateDir }));
  const environment = { ...process.env, ATOMAUT_HOST: hostFile, ATOMAUT_TICKET_HOST: hostFile, TMPDIR: world.temporary };
  const out = join(world.root, "out");
  const words = ["--repo", world.atomaut.repository, "--plan", world.plan, "--baseline", world.atomaut.plain, "--candidate", world.atomaut.better];
  const runs = join(world.stateDir, "evals", "runs", "mine");
  const child = spawn(process.execPath, ["src/commands/ticket-eval/eval-cli.ts", "run", ...words, "--out", runs, "--fake", 'touch "$EVAL_TICKET_DIR/started"; sleep 600'], { cwd: ROOT, env: environment, stdio: "ignore" });
  const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
  const record = join(runs, "live.json");
  const recorded = (): LiveRecord => JSON.parse(readFileSync(record, "utf8")) as LiveRecord;
  await until(() => existsSync(record) && isBuilding(recorded()));
  return { child, exited, environment, out, record, groups: recorded().groups };
}

const isBuilding = ({ folders }: LiveRecord): boolean => ["baseline", "candidate"].some((arm) => existsSync(join(folders[0], "trials", `ABC-1-${arm}-1`, "ticket", "started")));

async function until(isReached: Condition): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!isReached()) {
    assert.ok(Date.now() < deadline, "the state waited for never came");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const hasProcess = (pgid: number): boolean => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
};

const assertNothingLeft = async (world: RunWorld, { record, groups }: Started) => {
  await until(() => groups.every(({ pgid }) => !hasProcess(pgid)));
  assert.deepEqual(leftIn(world), []);
  assert.equal(existsSync(record), false);
};

test("a cancelled run ends its processes, removes its folders and exits 130", { skip }, async () => {
  const world = runWorld();
  const started = await startedRun(world);
  started.child.kill("SIGINT");
  assert.equal(await started.exited, 130);
  await assertNothingLeft(world, started);
});

test("what a killed run left is removed by the next atomaut eval command", { skip }, async () => {
  const world = runWorld();
  const started = await startedRun(world);
  started.child.kill("SIGKILL");
  await started.exited;
  assert.notDeepEqual(leftIn(world), []);
  const next = runNode({ dir: world.root, env: started.environment }, ROOT, ["src/bin.ts", "eval", "demo"]);
  assert.match(next.output, /eval: removed what the crashed run mine left/);
  await assertNothingLeft(world, started);
});
