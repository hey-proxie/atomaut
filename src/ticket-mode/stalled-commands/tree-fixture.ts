// @ts-check
/**
 * A real hung command for a test (HEY-367): a shell whose output goes to a `tasks/<id>.output` file, with a child that uses no CPU and writes nothing. The one place these tests start a program.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";

const HANG = "setInterval(() => {}, 1_000_000);";
const WAIT_STEP_MS = 50;
const WAIT_STEPS = 200;

/** Start the hung command with its output on `output`. `pids` are the shell's and its child's; `end` ends both. */
export async function hungCommand(output: string): Promise<Readonly<{ pids: readonly number[]; end: () => Promise<void> }>> {
  const file = openSync(output, "w");
  const shell = spawn("/bin/sh", ["-c", '"$1" -e "$2"; :', "sh", process.execPath, HANG], { detached: true, stdio: ["ignore", file, file] });
  closeSync(file);
  const end = endOf(shell);
  const child = await childOf(shell.pid!).catch(async (error: unknown) => {
    await end();
    throw error;
  });
  return { pids: [shell.pid!, child], end };
}

/** What ends `shell` and its whole process group, and settles once the shell has gone. */
function endOf(shell: ChildProcess): () => Promise<void> {
  const exited = new Promise<void>((done) => shell.once("exit", () => done()));
  return async () => {
    process.kill(-shell.pid!, "SIGKILL");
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
  const [child] = (await readFile(`/proc/${pid}/task/${pid}/children`, "utf8")).trim().split(" ").filter(Boolean);
  if (child !== undefined) return Number(child);
  await new Promise((done) => setTimeout(done, WAIT_STEP_MS));
  return null;
}
