/** HEY-489: `break-check` stopped by a signal in the middle of a fault of the worker's own */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { present } from "../lib/present.ts";
import { appears, copiesLeft, listening } from "./break-check.e2e.test.support.ts";
import { breakCheck } from "./command.ts";
import { canSandbox } from "./one-run/isolation.ts";
import { bareRepository, faultsFile } from "./own-forms.e2e.test.support.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const ARGV = ["--faults", "faults.json", "--", "node", "check.mjs"];
/** It takes long enough that a fault's limit, three times it, is not reached while the test signals. A fault that says `hang` marks its copy and waits, when it is asked to. */
const CHECK = `import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { value } from "./value.mjs";
await sleep(2000);
if (value === "hang" && process.env.MARK) { writeFileSync("mark", "hanging"); await sleep(600000); }
process.exit(value === "one" ? 0 : 1);`;

const filesOf = (root: string): string[] => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.parentPath.includes("/.git"))
  .map((entry) => `${join(entry.parentPath, entry.name)}: ${readFileSync(join(entry.parentPath, entry.name), "utf8")}`);
const stateOf = (root: string): unknown => ({ files: filesOf(root), status: fixtureGit(root, "status", "--porcelain", "--ignored") });

/**
 * Start `break-check`, send it `signal` while its last fault hangs, and check the working tree; then run it again to the end. The first run has `changed` over the environment. `bin.ts` runs break-check as a child, so the signal goes to the group, as `timeout` sends one.
 */
export async function stoppedBy(signal: "SIGTERM" | "SIGKILL", changed: NodeJS.ProcessEnv = {}) {
  const root = hangingRepository();
  const before = stateOf(root);
  const { child, printed, exit } = started(root, changed);
  await appears(child);
  assert.deepEqual(stateOf(root), before, "during the fault");
  process.kill(-present(child.pid, "the process id of the child"), signal);
  const code = await exit;
  assert.deepEqual(stateOf(root), before, "after the stop");
  return { printed: printed.join(""), code, again: () => finished(root, before) };
}

function hangingRepository(): string {
  const faults = faultsFile([["two", "value.mjs", '"one"', '"two"'], ["hangs", "value.mjs", '"one"', '"hang"']]);
  return bareRepository({ "value.mjs": 'export const value = "one";\n', "check.mjs": CHECK }, { "faults.json": faults });
}

/** `atomaut break-check` in `root`, as a worker runs it, in a group of its own, with `changed` over the environment. */
function started(root: string, changed: NodeJS.ProcessEnv) {
  const environment = { ...process.env, ATOMAUT_BUDGET_JOBS: "1", MARK: "1", ...changed };
  const child = spawn(process.execPath, [BIN, "break-check", ...ARGV], { cwd: root, env: environment, stdio: ["ignore", "pipe", "inherit"], detached: true });
  const printed: string[] = [];
  child.stdout.on("data", (chunk) => void printed.push(String(chunk)));
  const exit = new Promise<number | null>((done) => child.once("close", (code) => done(code)));
  return { child, printed, exit };
}

async function finished(root: string, before: unknown): Promise<string> {
  const { lines, print } = listening();
  const dependencies = { cwd: root, environment: { ...process.env, ATOMAUT_BUDGET_JOBS: "1", MARK: undefined }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox };
  assert.equal(await breakCheck(ARGV, dependencies), 0);
  assert.deepEqual(stateOf(root), before, "after the second run");
  assert.deepEqual(copiesLeft(), []);
  return lines.join("\n");
}
