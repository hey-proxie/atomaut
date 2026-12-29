/** HEY-441: the command on a small checkout whose test files depend on speed, or do not. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { ENDS_ON_TIME } from "../../../scripts/slow-core/ends-on-time.ts";
import { runFiles } from "../../../scripts/slow-core/run.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { isProcessRunning } from "../../lib/processes/process-running.test.support.ts";
import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slot-record.ts";
import { servedBoard } from "../suite-slots/suite-board.test.support.ts";
import type { Check } from "./slow-core.e2e.types.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = join(REPOSITORY, "scripts", "slow-core", "slow-core.ts");
const fromRepository = (path: string): string => JSON.stringify(join(REPOSITORY, path));

const config = (root: string): string => `export default {
  root: ${JSON.stringify(root)}, include: ["src/**/*.test.ts"], testEnvironment: "node", pool: { type: "forks", maxWorkers: 1 },
  globalSetup: [${fromRepository("src/test-host/private-temporary.ts")}, ${fromRepository("src/test-host/test-spawn-limit.ts")}],
  setupFiles: [${fromRepository("src/test-host/test-spawn-count-setup.ts")}],
};`;

/** Ends a program that starts another every 250 ms as soon as it has started one, so ending it late starts more. */
const COUNTS_ON_SPEED = `import { test } from "@rstest/core";
import { spawn } from "node:child_process";
import { once } from "node:events";
const LOOP = "const { spawn } = require('node:child_process'); const start = () => spawn('true'); start(); console.log('up'); setInterval(start, 250);";
test("a board that goes on working until it is stopped", async () => {
  const child = spawn(process.execPath, ["-e", LOOP], { stdio: ["ignore", "pipe", "inherit"] });
  await once(child.stdout, "data");
  const exited = once(child, "exit");
  child.kill();
  await exited;
});`;

/** Fails only in a run that has one core and whose own command has a busy process beside it, so that a slow run around this test's run does not fail it. */
const FAILS_ON_A_SLOW_CORE = `import { test, expect } from "@rstest/core";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
const read = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
const commandOf = (pid) => read("/proc/" + pid + "/cmdline");
const parentOf = (pid) => Number(read("/proc/" + pid + "/stat").split(") ").at(-1).split(" ")[1]);
const commandPid = () => { let pid = process.pid; while (pid > 1 && !commandOf(pid).includes("slow-core.ts")) pid = parentOf(pid); return pid; };
test("is not starved", () => {
  const command = commandPid();
  const busy = readdirSync("/proc").some((pid) => commandOf(pid).includes("turn % " + "1e7") && parentOf(pid) === command);
  expect(availableParallelism() === 1 && busy).toBe(false);
});`;

/** Says which process runs it, and never ends. */
const HANGS = `import { test } from "@rstest/core";
import { writeFileSync } from "node:fs";
test("hangs", async () => {
  writeFileSync("worker.pid", String(process.pid));
  await new Promise((resolve) => setTimeout(resolve, 1e9));
});`;

const STEADY = `import { test } from "@rstest/core";\nimport { spawnSync } from "node:child_process";\ntest("starts one program", () => { spawnSync("true"); });`;

function checkoutWith(files: Record<string, string>): string {
  const root = temporaryDirectory("slow-core-checkout-");
  const written = Object.entries({ "scripts/rstest/rstest.config.ts": config(root), "package.json": "{ \"type\": \"module\" }", ...files });
  for (const [path, text] of written) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  symlinkSync(join(REPOSITORY, "node_modules"), join(root, "node_modules"));
  return root;
}

const command = (root: string, arguments_: string[]) => runNode({ env: process.env } as Parameters<typeof runNode>[0], root, [CLI, "--root", root, ...arguments_]);

test("a file whose count moves with speed and a file that fails only when slow are named with both readings, and the check is red", () => {
  const root = checkoutWith({ "src/counts.e2e.test.ts": COUNTS_ON_SPEED, "src/starved.e2e.test.ts": FAILS_ON_A_SLOW_CORE });
  const { status, output } = command(root, ["--files", "src/counts.e2e.test.ts,src/starved.e2e.test.ts"]);
  assert.equal(status, 1, output);
  assert.match(output, /::error::src\/counts\.e2e\.test\.ts: started \d+ programs in the normal run and \d+ in the run with programs ended late/);
  assert.match(output, /::error::src\/starved\.e2e\.test\.ts: passed in the normal run and failed in the run on a slow core/);
});

test("a steady file is green, and so is a listed one whose count depends on when its programs end", () => {
  const [listed] = Object.keys(ENDS_ON_TIME);
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY, [listed]: COUNTS_ON_SPEED });
  const { status, output } = command(root, ["--files", `src/steady.e2e.test.ts,${listed}`]);
  assert.equal(status, 0, output);
  assert.ok(output.includes(`::notice::${listed}: opts out of the late end`), output);
  assert.match(output, /steady\.e2e\.test\.ts -- normal: 1 programs, pass; late end: 1 programs, pass; slow core: 1 programs, pass/);
});

test("a run that is not over at its deadline is ended and says nothing of its files", async () => {
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY });
  assert.equal(await runFiles({ root, mode: "normal", files: ["src/steady.e2e.test.ts"], core: 0, deadline: Date.now() }), null);
});

test("the files of a change are chosen from git, and a change to no module chooses none", () => {
  const root = checkoutWith({ "src/a.e2e.test.ts": "import \"./a.test.support.ts\";", "src/a.test.support.ts": "export {};", "README.md": "" });
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  fixtureGit(root, "init", "-q");
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "commit", "-qm", "base");
  writeFileSync(join(root, "README.md"), "changed\n");
  const chooses = () => command(root, ["--base", "HEAD", "--choose-only"]).output.trim();
  assert.equal(chooses(), "");
  assert.match(command(root, ["--base", "HEAD"]).output, /affects no end-to-end test file/);
  writeFileSync(join(root, "src/a.test.support.ts"), "export const changed = 1;\n");
  assert.equal(chooses(), "src/a.e2e.test.ts");
});

test("a test or hook has a minute, so that a hang fails while the check still has time", async () => {
  process.env.SLOW_CORE_ROOT = checkoutWith({});
  const { default: slow } = await import("../../../scripts/slow-core/rstest.config.ts");
  assert.deepEqual([slow.testTimeout, slow.hookTimeout], [60_000, 60_000]);
});

async function until(isDone: Check): Promise<void> {
  while (!isDone()) await delay(100);
}

test("interrupting the command ends the test run it started", async () => {
  const root = checkoutWith({ "src/hangs.e2e.test.ts": HANGS });
  const running = spawn(process.execPath, [CLI, "--root", root, "--files", "src/hangs.e2e.test.ts"], { stdio: "ignore" });
  const pidFile = join(root, "worker.pid");
  await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "");
  const worker = Number(readFileSync(pidFile, "utf8"));
  const exited = once(running, "exit");
  running.kill("SIGINT");
  assert.deepEqual(await exited, [130, null]);
  await until(() => !isProcessRunning(worker));
});

/** The environment of a run outside any budget run or slot, which is no runner's, with `slots` as its slot folder. */
const unleasedEnvironment = (slots: string): NodeJS.ProcessEnv => ({ ...process.env, CI: undefined, [SLOT_DIR_ENV]: slots, [SLOT_ENV]: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined });

const slotLocks = (directory: string): string[] => readdirSync(directory).filter((name) => /^slot-\d+\.lock$/.test(name));

test("outside a budget run the check asks the board for its lease, and takes no slot before it has one", async () => {
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY });
  const slots = temporaryDirectory("slow-core-slots-");
  const board = await servedBoard();
  board.block();
  const running = spawn(process.execPath, [CLI, "--root", root, "--files", "src/steady.e2e.test.ts"], { env: { ...unleasedEnvironment(slots), ATOMAUT_HOST: board.env.ATOMAUT_HOST, ATOMAUT_TICKET_HOST: undefined }, stdio: "ignore" });
  const exited = once(running, "exit");
  const isAsking = (): boolean => board.desk.waiting().some(({ name }) => name === "slow-core");
  await until(() => isAsking() || running.exitCode !== null);
  assert.ok(isAsking(), "the check ended without asking for a lease");
  assert.deepEqual(slotLocks(slots), []);
  board.open();
  assert.deepEqual(await exited, [0, null]);
  assert.deepEqual(slotLocks(slots), ["slot-0.lock"]);
  await board.close();
});
