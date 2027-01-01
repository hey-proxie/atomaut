/**
 * Test support for the cleanup cases: a run with a builder that never ends, and the check that nothing of it is left.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { leftIn, writeCase } from "./run.test.support.ts";
import type { Condition, RunWorld, Started } from "./run.test.support.types.ts";
import type { LiveRecord } from "./run.types.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Starts, in `world`, `atomaut eval run` with a builder that never ends, and resolves once that builder is running. */
export async function startedRun(world: RunWorld) {
  writeCase(world, { key: "ABC-1" });
  const [environment, out] = [environmentOf(world), join(world.root, "out")];
  const words = ["--repo", world.atomaut.repository, "--plan", world.plan, "--baseline", world.atomaut.plain, "--candidate", world.atomaut.better];
  const child = spawn(process.execPath, ["src/commands/ticket-eval/eval-cli.ts", "run", ...words, "--out", out, "--fake", 'touch "$EVAL_TICKET_DIR/started"; sleep 600'], { cwd: ROOT, env: environment, stdio: "ignore" });
  const exited = exitOf(child);
  const records = () => recordsOf(world);
  const recorded = (): LiveRecord => JSON.parse(readFileSync(records()[0], "utf8")) as LiveRecord;
  await until(() => records().length === 1 && isBuilding(recorded()));
  const [record] = records();
  return { child, exited, environment, out, record, groups: recorded().groups };
}

const exitOf = (child: ChildProcess): Promise<number | null> => new Promise((resolve) => child.on("exit", resolve));

/** The records of the runs under way on `world`'s host. */
function recordsOf(world: RunWorld): string[] {
  const runs = join(world.stateDir, "evals", "runs");
  return existsSync(runs) ? readdirSync(runs).map((id) => join(runs, id, "live.json")).filter((path) => existsSync(path)) : [];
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
