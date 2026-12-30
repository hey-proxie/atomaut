/**
 * HEY-159, ON THE HOST: a run doing heavy reads while another starts. The first run's scope holds a stand-in tree (a shell, an agent, a tool's shell and a reader that reads a 1 GiB file again and again, dropping it from
 * the page cache before each pass so that every byte comes from the disk); the second run's scope starts while it reads. The pressure watch, with 3 s and 6 s windows, names the first run and its reader, stops that reader
 * alone, and leaves both runs' shells alive. (The reader is a `python3` script and not `dd iflag=direct`, which this host's `dd`, uutils', refuses with "Invalid input".) Run with
 * ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus, as `atomaut budget run --name=hey-159-host-test -- <command>`: it is a heavy read.
 *
 * THE WATCH UNDER TEST TOUCHES NO REAL RUN: the scopes are in a slice of the test's own, outside the runs' slice, and the watch reads that slice alone. THE PRESSURE FIGURES ARE MADE UP from whether the reader lives (86% io full while it
 * reads, none after), because the host's own are what other work on it decides; every other figure (the scopes, `/proc/<pid>/io`, the start times and the signals) is the machine's.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt } from "../../../lib/attempt.ts";
import { present } from "../../../lib/present.ts";
import { isProcessRunning } from "../../../lib/processes/process-running.test.support.ts";
import { withSessionBus } from "../../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { loadSignals } from "../../board-signals/store.ts";
import { RUNS_CGROUP_ENV } from "../../host-memory/reading.ts";
import { endedChildrenOf, ioBytesOf, liveProcessReads, liveProcSeams, readRunProcesses, startTimeOf } from "../host-readings/run-processes.ts";
import { liveSampleSeams, takeSample } from "../sample.ts";
import type { HostSample } from "../sample.types.ts";
import { stall } from "../samples.test.support.ts";
import type { Condition, StandIn, StartedScope, StopTold } from "./watch.host.types.ts";
import { PressureWatch } from "./watch.ts";

const CGROUP_ROOT = "/sys/fs/cgroup";
const UNIT_WAIT_MS = 10_000;
const LOOK_MS = 500;
const GIB = 1024 ** 3;

restoreSessionBus();

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and reads a gigabyte from the disk: set ATOMAUT_HOST_TESTS=1, and run it through `atomaut budget run`";
  if (process.platform !== "linux") return "it needs systemd and /proc";
  return hasUserBus() ? false : "this machine has no user bus that busctl reaches";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Give this process the bus a run has switched off (HEY-294): `busctl --user` needs it, and without it these tests skip without a word. */
function restoreSessionBus(): void {
  Object.assign(process.env, withSessionBus(process.env));
}

const systemctl = (...arguments_: string[]): void => void execFileSync("systemctl", ["--user", ...arguments_], { stdio: "ignore" });

/** The reader: it drops the file from the page cache (which needs no privilege for a clean file) and reads all of it, again and again, until it is killed or 240 s have passed, twice its test's limit. */
const READER = `import os, sys, time
fd = os.open(sys.argv[1], os.O_RDONLY)
end = time.monotonic() + 240
while time.monotonic() < end:
    os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
    while os.read(fd, 1 << 20):
        pass
    os.lseek(fd, 0, 0)
`;

/**
 * The shell, the agent and the tool's shell of a stand-in run, and what the tool runs: the reader, or a sleep. Each is a file, so no shell runs the last command of another in its own place.
 *
 * @param directory where the scripts are written
 * @param file the file the reader reads
 */
function standIn(directory: string, file: string): Readonly<StandIn> {
  writeFileSync(join(directory, "reader.py"), READER);
  writeFileSync(join(directory, "tool.sh"), `python3 "${join(directory, "reader.py")}" "$1"\nsleep 600\n`);
  writeFileSync(join(directory, "idle.sh"), `sleep 600\n`);
  writeFileSync(join(directory, "agent.sh"), `sh "${join(directory, "$1.sh")}" "${file}"\nsleep 600\n`);
  writeFileSync(join(directory, "shell.sh"), `sh "${join(directory, "agent.sh")}" "$1"\nexit 0\n`);
  return { shell: join(directory, "shell.sh") };
}

/** A process started by `systemd-run` in the scope `unit` of `slice`, running `command`, once it is in that scope. */
async function inScope(unit: string, slice: string, command: readonly string[]): Promise<Readonly<StartedScope>> {
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, "--", ...command], { stdio: "ignore" });
  await until(`${unit} has its process`, () => cgroupOf(present(child.pid, "the process id of the scope child")).endsWith(`/${unit}`), UNIT_WAIT_MS);
  return { child, dir: cgroupOf(present(child.pid, "the process id of the scope child")) };
}

/** The cgroup directory of the process `pid`, or "" when it cannot be read. */
function cgroupOf(pid: number): string {
  try {
    const cgroupPath = present(/^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8")), "the cgroup path of the process");
    return join(CGROUP_ROOT, cgroupPath[1]);
  } catch {
    return "";
  }
}

/** Wait until `holds`, for at most `ms`, and fail naming `what` when it never does. */
async function until(what: string, holds: Condition, ms: number): Promise<void> {
  for (const deadline = Date.now() + ms; !(await holds()); await sleep(100)) assert.ok(Date.now() < deadline, `${what}: not within ${ms / 1000} s`);
}

/** The pids of the cgroup `directory`'s own processes, by what they run. */
const pidsOf = (directory: string): number[] => readFileSync(join(directory, "cgroup.procs"), "utf8").split("\n").filter(Boolean).map(Number);
const commandOf = (pid: number): string => readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim();

test("HEY-159: a run's heavy reads are named at 3 s and its reader is stopped at 6 s while another run starts, and both runs' shells go on", { skip: whyNot(), timeout: 120_000 }, async (context: TestContext) => {
  const dataDirectory = process.env.ATOMAUT_HOSTTEST_DIR ?? join(process.cwd(), "node_modules", ".cache", "hosttest");
  mkdirSync(dataDirectory, { recursive: true });
  const work = mkdtempSync(join(dataDirectory, "watch-"));
  const file = join(work, "big");
  const stamp = Date.now();
  const slice = `agent-org-hosttest-${stamp}.slice`;
  const unitA = `agent-org-run-HOSTTEST_1-${stamp}.scope`;
  const unitB = `agent-org-run-HOSTTEST_2-${stamp}.scope`;
  const children: ChildProcess[] = [];
  after(() => {
    for (const child of children) child.kill("SIGKILL");
    attempt(() => systemctl("stop", unitA, unitB, slice, "agent-org-hosttest.slice"));
    rmSync(work, { recursive: true, force: true });
  });
  execFileSync("dd", ["if=/dev/zero", `of=${file}`, "bs=1M", "count=1024", "conv=fsync"], { stdio: "ignore" });
  assert.equal(statSync(file).size, GIB, "the file is 1 GiB");
  const { shell } = standIn(work, file);

  const first = await inScope(unitA, slice, ["sh", shell, "tool"]);
  children.push(first.child);
  const sliceDirectory = join(first.dir, "..");
  const readerPid = (): number | undefined => pidsOf(first.dir).find((pid) => isProcessRunning(pid) && commandOf(pid).startsWith("python3 "));
  await until("run A's reader reads", () => readerPid() !== undefined, UNIT_WAIT_MS);
  const reader = present(readerPid(), "the process id of the python reader");
  const firstPids = pidsOf(first.dir).filter((pid) => pid !== reader);
  assert.equal(firstPids.length, 3, "a shell, an agent and a tool's shell");

  const second = await inScope(unitB, slice, ["sh", shell, "idle"]);
  children.push(second.child);
  const secondPids = pidsOf(second.dir);
  assert.ok(secondPids.length >= 2, "run B has its shell and its agent");

  const proc = liveProcSeams();
  const stopped: StopTold[] = [];
  const told: string[] = [];
  const sent: string[] = [];
  const stateDirectory = temporaryDirectory("watch-host-");
  const isReading = (): boolean => isProcessRunning(reader);
  const watch = new PressureWatch({
    stateDir: stateDirectory,
    processes: (scopes) => readRunProcesses(proc, sliceDirectory, scopes),
    startOf: (pid) => startTimeOf(proc, pid),
    endedChildren: (pid) => endedChildrenOf(proc, pid),
    hostDisk: async () => null,
    held: () => (isReading() ? 1 : 0),
    frozen: () => [],
    signal: (pid, signal) => { sent.push(`${signal} ${pid}`); process.kill(pid, signal); },
    stopped: (unit, body) => void stopped.push({ unit, body }),
    tell: (unit, text) => void told.push(`${unit}: ${text}`),
    log: (line) => context.diagnostic(line),
  }, { nameAfterMs: 3000, stopAfterMs: 6000, killAfterMs: 2000 });

  const look = async (): Promise<HostSample> => {
    const sample = await takeSample(liveSampleSeams({ [RUNS_CGROUP_ENV]: sliceDirectory }));
    assert.ok(!("unavailable" in sample), "unavailable" in sample ? sample.unavailable : "");
    const seen = { ...sample, psi: { ...sample.psi, io: isReading() ? stall(90, 86) : stall() } };
    await watch.onSample(seen);
    return seen;
  };

  let named: ReturnType<typeof loadSignals> = [];
  await until("run A is named", async () => { await look(); await sleep(LOOK_MS); named = loadSignals(stateDirectory); return named.length > 0; }, 15_000);
  assert.equal(named[0].kind, "pressure-cause");
  assert.equal(named[0].key, "HOSTTEST-1");
  assert.match(named[0].reason, new RegExp(`^HOSTTEST-1's command \`python3 .*reader\\.py .*\` \\(pid ${reader}\\) moved [\\d.]+ GB in [0-9] min while io full held 1 start; the board stops it at 0 min$`));
  assert.equal(sent.length, 0, "named, and not yet stopped");

  await until("the reader is stopped", async () => { await look(); await sleep(LOOK_MS); return stopped.length > 0; }, 15_000);
  assert.deepEqual(sent.slice(0, 1), [`SIGTERM ${reader}`]);
  assert.equal(stopped[0].unit, "agent-org-run-HOSTTEST_1");
  assert.equal(stopped[0].body.pid, reader);
  assert.equal(stopped[0].body.resource, "io");
  assert.match(told[0], /^agent-org-run-HOSTTEST_1: The board stopped your command `python3 /);
  await until("the reader has ended", () => !isProcessRunning(reader), 10_000);

  const calm = await look();
  assert.ok(sent.every((each) => each.endsWith(` ${reader}`)), `only the reader was signalled: ${sent.join(", ")}`);
  assert.ok(firstPids.every((pid) => isProcessRunning(pid)), "run A's shell, agent and tool's shell live");
  assert.ok(secondPids.every((pid) => isProcessRunning(pid)), "run B's processes all live");
  assert.ok(!("unavailable" in calm) && calm.psi.io.full.avg10 === 0, "the io figures have fallen");
  await look();
  await look();
  await look();
  assert.deepEqual(loadSignals(stateDirectory), [], "the hold is over once the quiet looks have passed, and B's start is held no more");
});

/** A parent that starts a child which writes 8 MiB to the disk and ends, and reaps it when a line comes on stdin. */
const LATE_REAPER = `import os, sys, time
child = os.fork()
if child == 0:
    with open(sys.argv[1], "wb") as f:
        f.write(b"x" * (8 << 20))
        f.flush()
        os.fsync(f.fileno())
    os._exit(0)
sys.stdin.readline()
os.waitpid(child, 0)
print("reaped", flush=True)
sys.stdin.readline()
`;

const written = (pid: number): number => present(ioBytesOf(readFileSync(`/proc/${pid}/io`, "utf8")), "the io byte counts of the process").written;

test("HEY-479: a real ended child stands until it is reaped, and then its bytes are its parent's", { skip: process.env.ATOMAUT_HOST_TESTS === "1" && process.platform === "linux" ? false : "it reads a real /proc: set ATOMAUT_HOST_TESTS=1", timeout: 60_000 }, async () => {
  const work = temporaryDirectory("late-reap-", join(process.cwd(), "node_modules", ".cache"));
  const parent = spawn("python3", ["-c", LATE_REAPER, join(work, "written")], { stdio: ["pipe", "pipe", "inherit"] });
  after(() => void parent.kill("SIGKILL"));
  const proc = liveProcSeams();
  let ended: Awaited<ReturnType<typeof endedChildrenOf>> = [];
  await until("the child has ended", async () => { ended = await liveProcessReads(async () => null).endedChildren(present(parent.pid, "the process id of the parent process")); return ended.length === 1; }, UNIT_WAIT_MS);
  const [child] = ended;
  assert.equal(await startTimeOf(proc, child.pid), child.started, "it stands");
  const before = written(present(parent.pid, "the process id of the parent process"));
  assert.ok(before < 8 * 1024 ** 2, `the parent has not its bytes yet: ${before}`);
  parent.stdin.write("\n");
  await until("the child is gone", async () => (await startTimeOf(proc, child.pid)) === null, UNIT_WAIT_MS);
  assert.ok(written(present(parent.pid, "the process id of the parent process")) - before >= 8 * 1024 ** 2, "and now they are its own");
  assert.deepEqual(await endedChildrenOf(proc, present(parent.pid, "the process id of the parent process")), []);
});
