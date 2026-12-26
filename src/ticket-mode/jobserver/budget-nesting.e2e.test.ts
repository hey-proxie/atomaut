// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a real budget run in a throwaway folder, with no board
/** HEY-223: a child that re-launches itself under `budget run` is refused at depth 2, and no process is left */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { JOBS_ENV, MEMORY_ENV, RUN_ENV } from "./budget-arguments.ts";
import type { GroupEnding } from "./budget-nesting.types.ts";

const COMMAND = new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url).pathname;
const BOUND_MS = 30_000;


/** Run `script` in its own process group, bounded, with no budget variable and `directory` for a home; answers how it ended. */
function runGroup(script: string, directory: string): Promise<GroupEnding> {
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: directory, XDG_STATE_HOME: directory, XDG_CACHE_HOME: directory };
  for (const name of [RUN_ENV, JOBS_ENV, MEMORY_ENV]) delete environment[name];
  environment[RUN_UNIT_ENV] = "";
  const child = spawn("sh", [script], { detached: true, env: environment, stdio: ["ignore", "ignore", "pipe"] });
  const pid = child.pid!;
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  const bound = setTimeout(() => killGroup(pid), BOUND_MS);
  return new Promise((resolve) =>
    child.on("close", (code) => {
      clearTimeout(bound);
      resolve({ code, stderr, pid });
    }),
  );
}

/** Kill the process group `pgid`, whether or not anything is left of it. */
function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/** Assert that the refusal said what it must exactly once and that the group of `ended` is gone. */
function assertRefusedAlone(ended: GroupEnding): void {
  const refusal = `budget run: already inside budget run replay (pid ${ended.pid}); the child must not re-launch itself`;
  assert.equal(ended.code, 1);
  assert.equal(ended.stderr.split(refusal).length - 1, 1);
  assert.equal(isGroupAlive(ended.pid), false);
}

/** Whether any process of the group `pgid` is left. */
function isGroupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

/** `relaunch.sh` in `directory`: the incident's script, with a check that never sees the variable. */
function relaunchScript(directory: string): string {
  const script = join(directory, "relaunch.sh");
  writeFileSync(script, `exec node ${COMMAND} run --name=replay -- sh "$0"\n`);
  return script;
}

test("HEY-223: a child that re-runs budget run fails at depth 2 with the message, and no process is left", async () => {
  const directory = mkdtempSync(join(tmpdir(), "budget-nesting-"));
  const ended = await runGroup(relaunchScript(directory), directory);
  try {
    assertRefusedAlone(ended);
  } finally {
    killGroup(ended.pid);
    rmSync(directory, { recursive: true, force: true });
  }
});
