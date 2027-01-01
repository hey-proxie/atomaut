/**
 * HEY-612, on a real host: in a real delegated scope with a small limit on `commands`, one large command and many small ones are each killed while a stand-in for the agent, larger than each small one, lives.
 * The scope gets its groups from `makeCommandsGroup`, and each command's shell moves itself with the script the worker settings give it. Only the limit is made small, so that the test takes little memory.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { SERVICE_UNITS_ENV } from "../../plugins/programs/service-manager-under-tests.ts";
import { whyNoScopes } from "../jobserver/lease.host.test.support.ts";
import type { BareRun, IsSeen } from "./commands-limit.host.e2e.types.ts";
import { COMMANDS_BYTES, makeCommandsGroup } from "./commands-limit.ts";
import { liveScopeSeams } from "./live.ts";
import { cpuQuotaArguments, liftCapsArguments } from "./scope.ts";

/** What the test's own units begin with: the live scope seams read them, which the guard on the service manager refuses a test otherwise (HEY-373). */
const OWN_UNITS = "agent-org-run-HOSTTEST";
process.env[SERVICE_UNITS_ENV] = OWN_UNITS;

const MB = 1024 ** 2;
const LIMIT_BYTES = 200 * MB;
const SCRIPT = new URL("../worker-files/commands-group.sh", import.meta.url).pathname;
/** A process that holds `mb` MB of private memory, and says so. */
const holding = (mb: number): string => `"${process.execPath}" -e 'const b = Buffer.alloc(${mb} * ${MB}, 1); console.log("held"); setTimeout(() => b.length, 60000)'`;

const cgroupOf = (pid: number | string): string => /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1] ?? "";

/** A real delegated scope of a run, stopped with the test of `context` and told apart by `name`, with the groups, the limit of `commands` lowered, and the agent's stand-in in `agent`. */
async function runScope(context: TestContext, name: string) {
  const unit = `agent-org-run-HOSTTEST_612${name}-${process.pid}${Date.now()}.scope`;
  const agent = spawn("systemd-run", ["--user", "--scope", "--quiet", "--slice=atomaut-commandstest.slice", `--unit=${unit}`, "-p", "Delegate=yes", "-p", "OOMPolicy=continue", "--", "sh", "-c", `echo 500 > /proc/self/oom_score_adj; exec ${holding(60)}`], { stdio: ["ignore", "pipe", "inherit"] });
  context.after(() => void spawnSync("systemctl", ["--user", "stop", unit]));
  let said = "";
  agent.stdout.on("data", (chunk) => { said += String(chunk); });
  const pid = agent.pid ?? 0;
  await until(() => said.includes("held"), "the stand-in holds its memory");
  const cgroup = cgroupOf(pid);
  await makeCommandsGroup(liveScopeSeams(), cgroup);
  const directory = join("/sys/fs/cgroup", cgroup);
  assert.equal(readFileSync(join(directory, "commands/memory.max"), "utf8").trim(), String(COMMANDS_BYTES));
  assert.equal(cgroupOf(pid), `${cgroup}/agent`);
  writeFileSync(join(directory, "commands/memory.max"), String(LIMIT_BYTES));
  writeFileSync(join(directory, "commands/memory.swap.max"), "0");
  return { agent, unit, directory, cgroup };
}

/** Wait until `isDone`, for no longer than 30 s, and fail saying `what` was waited for. */
async function until(isDone: IsSeen, what: string): Promise<void> {
  for (const end = Date.now() + 30_000; !isDone(); await sleep(100)) assert.ok(Date.now() < end, what);
}

/** `command` in a shell that starts in the agent's group of the scope at `directory`, as a Bash command of the agent's does, and moves itself with the worker's script. Answers its exit status and where it ran. */
function bare(directory: string, command: string): Promise<BareRun> {
  const shell = spawn("bash", ["-c", `echo $$ > "${directory}/agent/cgroup.procs" || exit 9; . "${SCRIPT}"; cat /proc/$$/cgroup; ${command}`], { stdio: ["ignore", "pipe", "ignore"] });
  let said = "";
  shell.stdout.on("data", (chunk) => { said += String(chunk); });
  return new Promise((done) => shell.on("close", (status) => done({ status, ranIn: /^0::(.*)$/m.exec(said)?.[1] ?? "", said })));
}

/** How many processes the kernel has killed for the limit of `commands` in the scope at `directory`. */
function kills(directory: string): number {
  const events = readFileSync(join(directory, "commands/memory.events"), "utf8");
  return Number(/^oom_kill (\d+)$/m.exec(events)?.[1] ?? 0);
}

const options = { skip: whyNoScopes(), timeout: 120_000 };

test("HEY-612: one bare command that outgrows the limit is killed with 137, and the agent's stand-in lives", options, async (context) => {
  const { agent, directory, cgroup } = await runScope(context, "large");
  const { status, ranIn } = await bare(directory, `${holding(400)}; exit $?`);
  assert.equal(ranIn, `${cgroup}/commands`);
  assert.equal(status, 137);
  assert.ok(kills(directory) > 0);
  assert.deepEqual([agent.exitCode, agent.signalCode], [null, null], "the agent's stand-in lives");
});

test("HEY-612: many bare commands, each smaller than the agent's stand-in, are killed at the limit and the stand-in is not", options, async (context) => {
  const { agent, directory, cgroup } = await runScope(context, "many");
  const small = `timeout 20 ${holding(25)} & pids="$pids $!"`;
  const { status, ranIn } = await bare(directory, `pids=; for i in 1 2 3 4 5 6 7 8 9; do ${small}; sleep 0.3; done; sleep 5; kill $pids; wait; exit 0`);
  assert.equal(ranIn, `${cgroup}/commands`);
  assert.equal(status, 0);
  assert.ok(kills(directory) > 0, "they reached the limit together");
  assert.deepEqual([agent.exitCode, agent.signalCode], [null, null], "the agent's stand-in lives");
});

test("HEY-612: the limit stands through the board's own property calls on the scope, and a command's scope made from `commands`, as `budget run` makes one, is outside it", options, async (context) => {
  const { unit, directory } = await runScope(context, "properties");
  const { busctl } = liveScopeSeams();
  await busctl(liftCapsArguments(unit));
  await busctl(cpuQuotaArguments(unit, 1));
  assert.equal(readFileSync(join(directory, "commands/memory.max"), "utf8").trim(), String(LIMIT_BYTES));
  const own = `${unit.replace(/\.scope$/, "")}-cmd.scope`;
  const { status, said } = await bare(directory, `systemd-run --user --scope --quiet --slice-inherit --unit=${own} -- cat /proc/self/cgroup`);
  assert.equal(status, 0);
  assert.match(said, new RegExp(String.raw`/atomaut-commandstest\.slice/${own.replaceAll(".", String.raw`\.`)}\n`));
});
