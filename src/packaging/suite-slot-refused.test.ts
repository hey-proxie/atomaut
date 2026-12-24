/**
 * no-token: none -- starts only `node`, `rstest`, `sh` and `flock` on slot directories this file makes; nothing reaches `gh`, `herdr` or the network
 *
 * A REFUSED SUITE SLOT STOPS THE RUN (HEY-346). rstest's loader drops the error a config throws and loads the config again in the same process, so a refusal must leave that process
 * as it found it: no {@link SLOT_ENV} and no slot held. Each case has a private slot directory and a stub `ionice`; the limits are far below the suite's, so that a run waiting on
 * itself fails soon.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { getPriority, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { lockFileOf, RUNS_LOG } from "../suite-slots/suite-slot-record.ts";
import { NICE_LEVEL, SLOT_COUNT, SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slots/suite-slot-hold.ts");
const RSTEST = join(REPO, "node_modules", "@rstest", "core", "bin", "rstest.js");
const RUN_LIMIT_MS = 60_000;
const MAX_NICE = 19;
const REFUSAL = /`ionice` failed \(stub ionice refuses\), so this suite is NOT being run/;

const scratch = mkdtempSync(join(tmpdir(), "suite-slot-refused-"));
/** How to end each process this file leaves running. */
const endings: (() => void)[] = [];
after(() => {
  for (const end of endings) end();
  rmSync(scratch, { recursive: true, force: true });
});
let counter = 0;
const fresh = (name: string): string => {
  counter += 1;
  const dir = join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const REFUSE_ALL = 'echo "stub ionice refuses" >&2; exit 1';
/** Let the check before queueing pass (`-c 3 /bin/sh …`), so the refusal comes with the slot already taken. */
const ONLY_THREADS = '[ "$3" = -p ] || exit 0';
const REFUSE = `${ONLY_THREADS}\n${REFUSE_ALL}`;

/** The environment of a run on this host, outside any slot, that shares the slot directory `dir` and finds `bin` first. */
const env = (dir: string, bin: string): NodeJS.ProcessEnv =>
  ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, [SLOT_DIR_ENV]: dir, PATH: `${bin}${delimiter}${process.env.PATH}` });

const lockFiles = (dir: string): string[] => Array.from({ length: SLOT_COUNT }, (_, index) => lockFileOf(dir, index));
/** Whether another process has `file` locked. It tries the lock, because a sandbox with its own pid namespace is shown none of them in `/proc/locks`. */
const isLocked = (file: string): boolean => spawnSync("flock", ["--nonblock", file, "true"]).status !== 0;
const runsLogged = (dir: string): number => (existsSync(join(dir, RUNS_LOG)) ? readFileSync(join(dir, RUNS_LOG), "utf8").split("\n").filter(Boolean).length : 0);

/** Hold slot `index` of `dir` from another process, until this file ends. On a host without `flock` it fails at once, and does not wait for a holder that never started. */
async function holdSlotOf(dir: string, index: number): Promise<void> {
  const holder = spawn("flock", [lockFiles(dir)[index], "sh", "-c", "echo held; exec sleep 120"], { stdio: ["ignore", "pipe", "ignore"], detached: true });
  if (holder.pid !== undefined) endings.push(() => process.kill(-holder.pid!, "SIGKILL"));
  await new Promise((done, fail) => {
    holder.once("error", fail);
    holder.stdout?.once("data", done);
  });
  assert.ok(isLocked(lockFiles(dir)[index]));
}

/** `rstest run` of one small test file of the repository, under its root config, on the slot directory `dir`. */
function rstestRun(dir: string): { status: number | null; output: string } {
  const args = ["run", "--config", "scripts/rstest/rstest.config.ts", "src/lib/attempt.test.ts"];
  const { status, stdout, stderr } = spawnSync(process.execPath, [RSTEST, ...args], { cwd: REPO, env: { ...env(dir, stubIonice(REFUSE)), TMPDIR: fresh("tmp") }, encoding: "utf8", timeout: RUN_LIMIT_MS, killSignal: "SIGKILL" });
  return { status, output: stdout + stderr };
}

/** A directory with an `ionice` that runs `body`, to go first on `PATH`. */
function stubIonice(body: string): string {
  const dir = fresh("bin");
  writeFileSync(join(dir, "ionice"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "ionice"), 0o755);
  return dir;
}

/** Run `body` in a `node` process that has `holdSuiteSlot`, on the slot directory `dir` with `bin` first on `PATH`, and answer what it prints as JSON. */
function inChild(dir: string, bin: string, body: string): unknown {
  const script = join(fresh("child"), "child.mjs");
  writeFileSync(script, `
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(SELF).href)};
import { getPriority } from "node:os";
import { spawnSync } from "node:child_process";
const attempt = () => holdSuiteSlot({ label: "stub", pollMs: 20 }).then(() => null, (error) => error.message);
const held = () => ${JSON.stringify(lockFiles(dir))}.filter((file) => spawnSync("flock", ["--nonblock", file, "true"]).status !== 0).length;
${body}
`);
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], { env: env(dir, bin), encoding: "utf8", timeout: RUN_LIMIT_MS, killSignal: "SIGKILL" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

describe("a suite slot refused because ionice failed", () => {
  test("stops a real rstest run, which prints the refusal", () => {
    const { status, output } = rstestRun(fresh("slots"));
    assert.match(output, REFUSAL);
    assert.equal(status, 1, output);
  });

  test("stops it too when the other slot is another process's, without waiting", async () => {
    const dir = fresh("slots");
    await holdSlotOf(dir, 0);
    const { status, output } = rstestRun(dir);
    assert.match(output, REFUSAL);
    assert.equal(status, 1, output);
  });

  test("does not queue for a slot when ionice fails outright and every slot is held", async () => {
    const dir = fresh("slots");
    await holdSlotOf(dir, 0);
    await holdSlotOf(dir, 1);
    const { refusal } = inChild(dir, stubIonice(REFUSE_ALL), `console.log(JSON.stringify({ refusal: await attempt() }));`) as { refusal: string };
    assert.match(refusal, REFUSAL);
  });

  test("leaves no slot held, no slot variable and no record of a run", () => {
    const dir = fresh("slots");
    const seen = inChild(dir, stubIonice(REFUSE), `
const refusal = await attempt();
console.log(JSON.stringify({ refusal, variable: process.env.${SLOT_ENV} ?? null, locked: held() }));
`) as { refusal: string; variable: string | null; locked: number };
    assert.match(seen.refusal, REFUSAL);
    assert.deepEqual([seen.variable, seen.locked, runsLogged(dir)], [null, 0, 0]);
  });

  test("gives a proper run to a second load when the failure was passing", () => {
    const dir = fresh("slots");
    const calls = join(fresh("ionice"), "calls");
    const bin = stubIonice(`${ONLY_THREADS}\necho call >> '${calls}'\n[ "$(wc -l < '${calls}')" -gt 1 ] && exit 0\n${REFUSE_ALL}`);
    const seen = inChild(dir, bin, `
const first = await attempt();
const second = await attempt();
console.log(JSON.stringify({ first, second, variable: process.env.${SLOT_ENV} ?? null, nice: getPriority() }));
`) as { first: string; second: string | null; variable: string; nice: number };
    assert.match(seen.first, REFUSAL);
    assert.deepEqual([seen.second, seen.variable, runsLogged(dir)], [null, "0", 1]);
    assert.equal(readFileSync(calls, "utf8"), "call\ncall\n", "the second load lowered the priority itself");
    assert.equal(seen.nice, Math.min(MAX_NICE, getPriority() + NICE_LEVEL), "the refused load added no niceness of its own");
  });

  test("is a refusal, not a crash, when ionice cannot be started", () => {
    const dir = fresh("slots");
    const bin = stubIonice("");
    writeFileSync(join(bin, "ionice"), "#!/nonexistent/interpreter\n");
    const { refusal } = inChild(dir, bin, `console.log(JSON.stringify({ refusal: await attempt() }));`) as { refusal: string };
    assert.match(refusal, /`ionice` failed \(.*ENOENT.*\), so this suite is NOT being run/);
  });

  test("frees the slot on an error that is no refusal, and throws that error", () => {
    const dir = fresh("slots");
    const seen = inChild(dir, stubIonice("exit 0"), `
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
os.setPriority = () => { throw new Error("the thread has ended"); };
syncBuiltinESMExports();
const thrown = await attempt();
console.log(JSON.stringify({ thrown, variable: process.env.${SLOT_ENV} ?? null, locked: held() }));
`);
    assert.deepEqual(seen, { thrown: "the thread has ended", variable: null, locked: 0 });
  });
});
