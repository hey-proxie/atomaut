/**
 * Test support for the cleanup cases: a run with a builder that never ends, and the check that nothing of it is left.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { leftIn, writeCase } from "./run.test.support.ts";
import type { Condition, RunWorld, Started } from "./run.test.support.types.ts";
import type { LiveRecord } from "./run.types.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Starts, in `world`, `atomaut eval run` with a builder that never ends, and resolves once that builder is running. */
export async function startedRun(world: RunWorld) {
  writeCase(world, { key: "ABC-1" });
  const environment = environmentOf(world);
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

/** The environment of a command on `world`'s host, whose host file is written here. */
function environmentOf(world: RunWorld) {
  mkdirSync(world.stateDir, { recursive: true });
  const hostFile = join(world.root, "host.json");
  writeFileSync(hostFile, JSON.stringify({ clones: { widgets: world.target.repository }, stateDir: world.stateDir }));
  return { ...process.env, ATOMAUT_HOST: hostFile, ATOMAUT_TICKET_HOST: hostFile, TMPDIR: world.temporary };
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

export const assertNothingLeft = async (world: RunWorld, { record, groups }: Started) => {
  await until(() => groups.every(({ pgid }) => !hasProcess(pgid)));
  assert.deepEqual(leftIn(world), []);
  assert.equal(existsSync(record), false);
};
