/**
 * HEY-294, ON THE HOST: a child of `budget run` asks the user manager for a scope of its own, as Chromium does, and stays in the command's; a command that grows past its cap is stopped while the rest of the run lives; and a
 * live scope's cap rises with the session bus off. Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { attempt } from "../../../lib/attempt.ts";
import { present } from "../../../lib/present.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV, withSessionBus } from "../../../lib/processes/session-bus.ts";
import { temporaryDirectoryForFile } from "../../../lib/temporary-fixture.ts";
import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { JOBS_ENV, RUN_ENV } from "../budget-arguments.ts";
import { main } from "../budget-command.ts";
import type { CommandDependencies } from "../index.types.ts";
import { liveDependencies } from "../live-dependencies.ts";
import { capArguments, capOf, raiseCap } from "./command-cap.ts";
import type { ReadChooser, RecordedStop } from "./command-cap.types.ts";

const MIB = 1024 ** 2;
const SMALL_CAP = 300 * MIB;
/** Where the growing process gives up, so that a cap that does not hold costs the host no more than this. */
const GROWTH_END_MIB = 1024;
const UNIT = `agent-org-run-HEYTEST_${process.pid}`;

/** Why these tests cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and fills 300 MB of memory: set ATOMAUT_HOST_TESTS=1 to run it";
  if (process.platform !== "linux") return "it needs systemd and /proc";
  const bus = attempt(() => execFileSync("busctl", ["--user", "status"], { stdio: "ignore", env: withSessionBus(process.env) }));
  return bus.ok ? false : "this machine has no user bus that busctl reaches";
}

const skip = whyNot();
const directory = skip === false ? temporaryDirectoryForFile("command-cap-host-") : "";
const started: ChildProcess[] = [];

after(() => {
  for (const child of started) child.kill("SIGKILL");
});

/** Run a script that asks for a scope, with `bus` for its address, under a real `budget run`, and answer the cgroup it wrote into `into`. */
async function cgroupAfter(into: string, bus: string): Promise<string> {
  await main(["run", "--name=heytest-escape", "--jobs=1", "--memory=64M", "--", "sh", asksForScope(into, bus)], liveDependencies(runShell()));
  return readFileSync(join(directory, into), "utf8").trim();
}

/** The environment of a run's shell: its unit, no board, and the real session bus, as a pane opened before this release has. */
function runShell(): NodeJS.ProcessEnv {
  writeFileSync(join(directory, "host.json"), JSON.stringify({ stateDir: join(directory, "state") }));
  const environment: NodeJS.ProcessEnv = { ...withSessionBus(process.env), [RUN_UNIT_ENV]: UNIT, ATOMAUT_HOST: join(directory, "host.json"), ATOMAUT_TICKET_HOST: join(directory, "host.json") };
  Reflect.deleteProperty(environment, RUN_ENV);
  Reflect.deleteProperty(environment, JOBS_ENV);
  return environment;
}

/** A script that asks the user manager for a scope of its own, with `bus` for the address when given, then writes the cgroup it is in to `into`. */
function asksForScope(into: string, bus: string): string {
  const script = join(directory, `${into}.sh`);
  const ask = `busctl --user call org.freedesktop.systemd1 /org/freedesktop/systemd1 org.freedesktop.systemd1.Manager StartTransientUnit 'ssa(sv)a(sa(sv))' "heytest-own-$$.scope" fail 1 PIDs au 1 $$ 0`;
  writeFileSync(script, `${bus} ${ask}\nsleep 1\ncat /proc/$$/cgroup > "${join(directory, into)}"\n`);
  return script;
}

test("HEY-294: a child of budget run that asks for a scope of its own stays in the command's scope", { skip }, async () => {
  assert.match(await cgroupAfter("kept", ""), new RegExp(String.raw`/${UNIT}-cmd-\d+\.scope$`));
});

test("HEY-294: the control: with the bus given back, the same child leaves the command's scope", { skip }, async () => {
  assert.match(await cgroupAfter("left", `${SESSION_BUS_ENV}="unix:path=$XDG_RUNTIME_DIR/bus"`), /\/heytest-own-\d+\.scope$/);
});

const STOPS = 50;
/** How long the first read of a held-back stop waits: long enough for its scope to have settled, which on systemd 255 removes the peak nobody read. */
const HOLD_BACK_MS = 500;
const LONGEST_PAUSE_MS = 100;
const RECORDED = ["LoadState", "ActiveState", "Result", "MemoryPeak", "MemoryMax"];

/** Run one growing command under its cap with no board to reach, its first read of the scope held back for `holdBackMs`, and answer what happened. */
async function recordedStop(holdBackMs: number): Promise<RecordedStop> {
  const said: string[] = [];
  const reads: string[] = [];
  const live = smallCapped(said);
  const systemctl: CommandDependencies["systemctl"] = async (commandArguments) => {
    const isShow = commandArguments[0] === "show";
    if (isShow && reads.length === 0) await sleep(holdBackMs);
    const text = await live.systemctl(commandArguments);
    if (isShow) reads.push(RECORDED.map((name) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1] ?? "?").join("/"));
    return text;
  };
  const dependencies = { ...live, systemctl, connect: () => Promise.reject(new Error("no board")), pause: (ms: number) => sleep(Math.min(ms, LONGEST_PAUSE_MS)) };
  const code = await main(["run", "--elastic", "--name=heytest-grow", "--jobs=1", "--memory=64M", "--", "sh", growing()], dependencies);
  return { holdBackMs, code, said: said.at(-1) ?? "", reads };
}

/** The live dependencies with the command's cap cut to {@link SMALL_CAP}, what is said kept in `said`. */
function smallCapped(said: string[]): CommandDependencies {
  const live = liveDependencies(runShell());
  const run: CommandDependencies["run"] = (argv, environment) => live.run(argv.map((argument) => (argument.startsWith("MemoryMax=") ? `MemoryMax=${SMALL_CAP}` : argument)), environment);
  return { ...live, run, err: (line) => void said.push(line) };
}

/** A shell script whose child takes memory without end, up to {@link GROWTH_END_MIB}. */
function growing(): string {
  writeFileSync(join(directory, "grow.py"), `held = []\nwhile len(held) < ${GROWTH_END_MIB / 16}:\n    held.append(b"x" * (16 << 20))\n`);
  writeFileSync(join(directory, "grow.sh"), `python3 "${join(directory, "grow.py")}"\necho the grower was stopped and its shell lived > "${join(directory, "shell-lived")}"\n`);
  return join(directory, "grow.sh");
}

test("HEY-294: a command that grows past its cap is stopped with 137 and told why, while the rest of the run lives", { skip }, async () => {
  const sibling = spawn("sleep", ["60"], { stdio: "ignore" });
  started.push(sibling);
  const said: string[] = [];
  const code = await main(["run", "--elastic", "--name=heytest-grow", "--jobs=1", "--memory=64M", "--", "sh", growing()], smallCapped(said));
  console.log(said.join("\n"));
  assert.equal(code, 137);
  assert.match(present(said.at(-1), "the last line said by the budget"), /^budget: heytest-grow was stopped: it grew past 0\.3 GB, its lease and headroom\./);
  assert.equal(attempt(() => readFileSync(join(directory, "shell-lived"), "utf8")).ok, false, "the whole command ended, not its grower alone");
  assert.equal(sibling.exitCode, null);
  assert.equal(sibling.signalCode, null);
});

/** The cgroup directory of the process `pid` once it is in the scope `scope`, looked at up to `tries` more times. */
async function cgroupIn(pid: number, scope: string, tries = 100): Promise<string> {
  let group = cgroupPathOf(pid);
  for (let left = tries; !group.endsWith(`/${scope}`) && left > 0; left -= 1) {
    await sleep(100);
    group = cgroupPathOf(pid);
  }
  if (!group.endsWith(`/${scope}`)) throw new Error(`${pid} did not enter ${scope}`);
  return join("/sys/fs/cgroup", group);
}

/** The cgroup path of the process `pid`, as `/proc` names it now. */
function cgroupPathOf(pid: number): string {
  return present(/^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8")), "the cgroup path of the process")[1];
}

test("HEY-294: a live scope's cap rises with the session bus off", { skip }, async () => {
  process.env[SESSION_BUS_ENV] = NO_SESSION_BUS;
  const scope = `${UNIT}-cmd-raise${Date.now()}.scope`;
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, ...capArguments(SMALL_CAP), "--", "sleep", "60"], { stdio: "ignore" });
  started.push(child);
  const group = await cgroupIn(present(child.pid, "the process id of the capped scope child"), scope);
  const max = (): number => Number(readFileSync(join(group, "memory.max"), "utf8"));
  assert.equal(max(), SMALL_CAP);
  assert.equal(await raiseCap(liveDependencies(), scope, 1024 * MIB), null);
  assert.equal(max(), capOf(1024 * MIB));
});

test("HEY-467: after a stop at the cap, the user manager's list of failed units does not hold the scope", { skip }, async () => {
  const said: string[] = [];
  const dependencies = smallCapped(said);
  const scopes: string[] = [];
  const run: CommandDependencies["run"] = (argv, environment) => {
    scopes.push(present(argv.find((argument) => argument.startsWith("--unit=")), "the unit argument of the command line").slice("--unit=".length));
    return dependencies.run(argv, environment);
  };
  assert.equal(await main(["run", "--name=heytest-failed", "--jobs=1", "--memory=64M", "--", "sh", growing()], { ...dependencies, run }), 137);
  const failed = execFileSync("systemctl", ["--user", "list-units", "--state=failed", "--plain", "--no-legend"], { encoding: "utf8", env: withSessionBus(process.env) });
  assert.ok(!failed.includes(scopes[0]), failed);
});

/** Print each of `stops` with every read, then the tally of the held-back and of the prompt ones. */
function printStops(stops: readonly RecordedStop[]): void {
  console.log(`reads are ${RECORDED.join("/")}`);
  for (const [index, stop] of stops.entries()) console.log(`stop ${index + 1} ${stop.holdBackMs > 0 ? "held-back" : "prompt"} exit ${stop.code}: ${stop.reads.join(" | ")}`);
  for (const holdBackMs of [HOLD_BACK_MS, 0]) {
    const some = stops.filter((stop) => stop.holdBackMs === holdBackMs);
    console.log(`${holdBackMs > 0 ? "held-back" : "prompt"}: first read ${tally(some, (reads) => reads[0])}; last read ${tally(some, (reads) => reads.at(-1))}; most reads ${Math.max(...some.map((stop) => stop.reads.length))}`);
  }
}

/** How many of `stops` had each answer at the read `at` chooses. */
function tally(stops: readonly RecordedStop[], at: ReadChooser): string {
  const counts = new Map<string, number>();
  for (const stop of stops) counts.set(at(stop.reads) ?? "none", (counts.get(at(stop.reads) ?? "none") ?? 0) + 1);
  return [...counts].map(([answer, count]) => `${count} x ${answer}`).join(", ");
}

test("HEY-483: 50 commands stopped at their cap are each told why", { skip }, async () => {
  const stops: RecordedStop[] = [];
  for (let index = 0; index < STOPS; index += 1) stops.push(await recordedStop(index % 2 === 1 ? HOLD_BACK_MS : 0));
  printStops(stops);
  for (const [index, { code, said }] of stops.entries()) {
    assert.equal(code, 137, `stop ${index + 1}`);
    assert.match(said, /^budget: heytest-grow was stopped: it grew past 0\.3 GB, its lease and headroom\./, `stop ${index + 1}`);
  }
});
