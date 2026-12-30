/**
 * A REFUSED SUITE SLOT STOPS THE RUN (HEY-346). rstest's loader drops the error a config throws and loads the config again in the same process, so a refusal must leave that process
 * as it found it: no {@link SLOT_ENV} and no slot held. Each case has a private slot directory and a stub `ionice`; the limits are far below the suite's, so that a run waiting on
 * itself fails soon.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { getPriority, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { present } from "../../lib/present.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { lockFileOf, RUNS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../../suite-slots/suite-slots-program.ts";
import { NICE_LEVEL } from "../../suite-slots/suite-slots-program/holder-terms.ts";
import { noBoard } from "./suite-board.test.support.ts";
import type { Ending, RefusalReport, RstestRun, TwoLoads } from "./suite-slot-refused.types.ts";

const SKIP = { skip: needsProc() };

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slots/suite-slot-hold-program.ts");
const RSTEST = join(REPO, "node_modules", "@rstest", "core", "bin", "rstest.js");
const RUN_LIMIT_MS = 60_000;
const MAX_NICE = 19;
const REFUSAL = /`ionice` failed \(stub ionice refuses\), so this suite is NOT being run/;

const scratch = mkdtempSync(join(tmpdir(), "suite-slot-refused-"));
/** How to end each process this file leaves running. */
const endings: Ending[] = [];
after(() => {
  for (const end of endings) end();
  rmSync(scratch, { recursive: true, force: true });
});
const fresh = (name: string): string => mkdtempSync(join(scratch, `${name}-`));

const REFUSE_ALL = 'echo "stub ionice refuses" >&2; exit 1';
/** Let the check before queueing pass (`-c 3 /bin/sh …`), so the refusal comes with the slot already taken. */
const ONLY_THREADS = '[ "$3" = -p ] || exit 0';
const REFUSE = `${ONLY_THREADS}\n${REFUSE_ALL}`;

/** The environment of a run on this host, outside any slot, that shares the slot directory `directory` and finds `bin` first. */
const environment = (directory: string, bin: string): NodeJS.ProcessEnv =>
  ({ ...process.env, ...noBoard(), CI: undefined, [SLOT_ENV]: undefined, [SLOT_DIR_ENV]: directory, PATH: `${bin}${delimiter}${process.env.PATH}` });

const lockFiles = (directory: string): string[] => [0, 1].map((index) => lockFileOf(directory, index));
/** Whether another process has `file` locked. It tries the lock, because a sandbox with its own pid namespace is shown none of them in `/proc/locks`. */
const isLocked = (file: string): boolean => spawnSync("flock", ["--nonblock", file, "true"]).status !== 0;
const runsLogged = (directory: string): number => (existsSync(join(directory, RUNS_LOG)) ? readFileSync(join(directory, RUNS_LOG), "utf8").split("\n").filter(Boolean).length : 0);

/** Hold slot `index` of `directory` from another process, until this file ends. On a host without `flock` it fails at once, and does not wait for a holder that never started. */
async function holdSlotOf(directory: string, index: number): Promise<void> {
  const holder = spawn("flock", [lockFiles(directory)[index], "sh", "-c", "echo held; exec sleep 120"], { stdio: ["ignore", "pipe", "ignore"], detached: true });
  if (holder.pid !== undefined) endings.push(() => process.kill(-present(holder.pid, "the process id of the flock holder"), "SIGKILL"));
  await new Promise((done, fail) => {
    holder.once("error", fail);
    holder.stdout?.once("data", done);
  });
  assert.ok(isLocked(lockFiles(directory)[index]));
}

/** `rstest run` of one small test file of the repository, under its root config, on the slot directory `directory`. */
function rstestRun(directory: string): RstestRun {
  const arguments_ = ["run", "--config", "scripts/rstest/rstest.config.ts", "src/lib/attempt.test.ts"];
  const { status, stdout, stderr } = spawnSync(process.execPath, [RSTEST, ...arguments_], { cwd: REPO, env: { ...environment(directory, stubIonice(REFUSE)), TMPDIR: fresh("tmp") }, encoding: "utf8", timeout: RUN_LIMIT_MS, killSignal: "SIGKILL" });
  return { status, output: stdout + stderr };
}

/** A directory with an `ionice` that runs `body`, to go first on `PATH`. */
function stubIonice(body: string): string {
  const directory = fresh("bin");
  writeFileSync(join(directory, "ionice"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(directory, "ionice"), 0o755);
  return directory;
}

const cache: { loads?: ReturnType<typeof twoLoads> } = {};
const twoLoadsOnce = (): ReturnType<typeof twoLoads> => (cache.loads ??= twoLoads());

/** One process loads twice: the first load is refused and the second is not, which is the two loads a passing failure gets. */
function twoLoads() {
  const directory = fresh("slots");
  const calls = join(fresh("ionice"), "calls");
  const bin = stubIonice([ONLY_THREADS, `echo call >> '${calls}'`, `[ "$(wc -l < '${calls}')" -gt 1 ] && exit 0`, REFUSE_ALL].join("\n"));
  const seen = inChild(directory, bin, `
const first = await attempt();
const refused = { variable: process.env.${SLOT_ENV} ?? null, locked: held() };
const logged = () => existsSync(${JSON.stringify(join(directory, RUNS_LOG))}) ? readFileSync(${JSON.stringify(join(directory, RUNS_LOG))}, "utf8").split(String.fromCharCode(10)).filter(Boolean).length : 0;
refused.runs = logged();
const second = await attempt();
console.log(JSON.stringify({ first, refused, second, variable: process.env.${SLOT_ENV} ?? null, nice: getPriority() }));
`) as TwoLoads;
  return { seen, directory, calls };
}

/** Run `body` in a `node` process that has `holdSuiteSlot`, on the slot directory `directory` with `bin` first on `PATH`, and answer what it prints as JSON. */
function inChild(directory: string, bin: string, body: string): unknown {
  const script = join(fresh("child"), "child.mjs");
  writeFileSync(script, `
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(SELF).href)};
import { getPriority } from "node:os";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
const attempt = () => holdSuiteSlot({ label: "stub", pollMs: 20 }).then(() => null, (error) => error.message);
const held = () => ${JSON.stringify(lockFiles(directory))}.filter((file) => spawnSync("flock", ["--nonblock", file, "true"]).status !== 0).length;
${body}
`);
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], { env: environment(directory, bin), encoding: "utf8", timeout: RUN_LIMIT_MS, killSignal: "SIGKILL" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

describe("a suite slot refused because ionice failed", () => {
  test("stops a real rstest run, which prints the refusal", SKIP, () => {
    const { status, output } = rstestRun(fresh("slots"));
    assert.match(output, REFUSAL);
    assert.equal(status, 1, output);
  });

  test("stops it too when the other slot is another process's, without waiting", SKIP, async () => {
    const directory = fresh("slots");
    await holdSlotOf(directory, 0);
    const { status, output } = rstestRun(directory);
    assert.match(output, REFUSAL);
    assert.equal(status, 1, output);
  });

  test("does not queue when ionice fails outright, however many suites run", async () => {
    const directory = fresh("slots");
    await holdSlotOf(directory, 0);
    await holdSlotOf(directory, 1);
    const { refusal } = inChild(directory, stubIonice(REFUSE_ALL), `console.log(JSON.stringify({ refusal: await attempt() }));`) as RefusalReport;
    assert.match(refusal, REFUSAL);
  });

  test("leaves no slot held, no slot variable and no record of a run", SKIP, () => {
    const { seen } = twoLoadsOnce();
    assert.match(seen.first, REFUSAL);
    assert.deepEqual([seen.refused.variable, seen.refused.locked, seen.refused.runs], [null, 0, 0]);
  });

  test("gives a proper run to a second load when the failure was passing", SKIP, () => {
    const { seen, directory, calls } = twoLoadsOnce();
    assert.match(seen.first, REFUSAL);
    assert.deepEqual([seen.second, seen.variable, runsLogged(directory)], [null, "0", 1]);
    assert.equal(readFileSync(calls, "utf8"), "call\ncall\n", "the second load lowered the priority itself");
    assert.equal(seen.nice, Math.min(MAX_NICE, getPriority() + NICE_LEVEL), "the refused load added no niceness of its own");
  });

  test("is a refusal, not a crash, when ionice cannot be started", () => {
    const directory = fresh("slots");
    const bin = stubIonice("");
    writeFileSync(join(bin, "ionice"), "#!/nonexistent/interpreter\n");
    const { refusal } = inChild(directory, bin, `console.log(JSON.stringify({ refusal: await attempt() }));`) as RefusalReport;
    assert.match(refusal, /`ionice` failed \(.*ENOENT.*\), so this suite is NOT being run/);
  });

  test("frees the slot on an error that is no refusal, and throws that error", SKIP, () => {
    const directory = fresh("slots");
    const seen = inChild(directory, stubIonice("exit 0"), `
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
