// @ts-check
/**
 * A real hung command for a test (HEY-367): a shell whose output goes to a `tasks/<id>.output` file, with a child that uses no CPU and writes nothing. The one place these tests start a program.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { present } from "../../lib/present.ts";
import type { HungCommand } from "./tree-fixture.types.ts";

const HANG = "setInterval(() => {}, 1_000_000);";
const WAIT_STEP_MS = 50;
const WAIT_STEPS = 200;

/** Start the hung command with its output on `output`. `pids` are the shell's and its child's; `end` ends both. */
export async function hungCommand(output: string): Promise<HungCommand> {
  const file = openSync(output, "w");
  const shell = spawn("/bin/sh", ["-c", '"$1" -e "$2"; :', "sh", process.execPath, HANG], { detached: true, stdio: ["ignore", file, file] });
  closeSync(file);
  const end = endOf(shell);
  const child = await childOrEnd(present(shell.pid, "the process id of the shell"), end);
  return { pids: [present(shell.pid, "the process id of the shell"), child], end, [Symbol.asyncDispose]: end };
}

/** The first child of the process `pid`; when it never gets one, `end` ends the shell first and the error goes on. */
async function childOrEnd(pid: number, end: HungCommand["end"]): Promise<number> {
  try {
    return await childOf(pid);
  } catch (error: unknown) {
    await end();
    throw error;
  }
}

/** What ends `shell` and its whole process group, and settles once the shell has gone. */
function endOf(shell: ChildProcess): HungCommand["end"] {
  const exited = new Promise<void>((done) => shell.once("exit", () => done()));
  return async () => {
    process.kill(-present(shell.pid, "the process id of the shell"), "SIGKILL");
    await exited;
  };
}

/** The first child of the process `pid`, once it has one. */
async function childOf(pid: number): Promise<number> {
  for (let step = 0; step < WAIT_STEPS; step += 1) {
    const child = await lookedForChild(pid);
    if (child !== null) return child;
  }
  throw new Error(`process ${pid} started no child`);
}

/** The first child of `pid` now, or null after a short pause. */
async function lookedForChild(pid: number): Promise<number | null> {
  const children = await readFile(`/proc/${pid}/task/${pid}/children`, "utf8");
  const child = children.trim().split(" ").find(Boolean);
  if (child !== undefined) return Number(child);
  await new Promise((done) => setTimeout(done, WAIT_STEP_MS));
  return null;
}
