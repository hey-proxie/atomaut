/**
 * HEY-610: an interrupted or cut-off `budget run` ends everything it started and gives its lease back. A real `budget run` on a made-up desk on a served socket, interrupted while it waits and while it runs,
 * by a signal and by its output going away. It gets no scope, as in a reviewer's sandbox.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { closeSync, constants, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { environment, freshIn, killAll, pause, until } from "../../packaging/slot-ceiling/slot-ceiling.test.support.ts";
import { startUnderBudget } from "../../suite-slots/leased-start.ts";
import { closedAfter, madeUpDesk, socketStateDirectory } from "./desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "./socket.ts";

const BUDGET = fileURLToPath(new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url));
const PRESSED = { state: "pressure", why: "memory some 12.0%", quiet: 0 } as const;
const CALM = { state: "calm", why: "", quiet: 0 } as const;
const SKIP = { skip: process.platform === "linux" ? false : "processes are followed through /proc" };

/**
 * A command that starts three things that would go on by themselves, each writing its pid: a grandchild, one that ignores the signals, and one whose parent ends at once, so it is no descendant any more. The
 * command then waits on the first two.
 */
const COMMAND = `
sh -c 'sleep 300 & echo $! > "$0/grandchild"; wait' "$1" &
sh -c 'trap "" INT TERM HUP; echo $$ > "$0/stubborn"; for turn in $(seq 120); do sleep 1; done' "$1" &
( sleep 300 & echo $! > "$1/orphan" )
echo started > "$1/started"
wait
`;

/** Long enough for the output's readers to be looked for twice. */
const LOOKS_MS = 1200;
/** Under the grace of 5 s, with room for a signal the slow-core check sends a second late. */
const BEFORE_THE_GRACE_IS_OVER_MS = 4000;

const scratch = temporaryDirectoryForFile("interrupted-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

type MadeHost = Awaited<ReturnType<typeof host>>;

/** `budget run` on `made` with its output in a pipe, and what closes the only reader of it. */
function runPiped(made: MadeHost) {
  const pipe = join(made.directory, "output");
  execFileSync("mkfifo", [pipe]);
  const reader = openSync(pipe, constants.O_RDONLY | constants.O_NONBLOCK);
  const writer = openSync(pipe, "w");
  const running = run(made, writer);
  closeSync(writer);
  return { ...running, cut: () => closeSync(reader) };
}

/** `budget run` on `made`, its output to `stdio`. */
function run(made: MadeHost, stdio: "ignore" | "pipe" | number) {
  const child = spawn(process.execPath, made.argv, { env: made.environment_, cwd: made.directory, stdio: ["ignore", stdio, stdio], detached: true });
  started.push(child);
  return { child, exit: new Promise<number | string | null>((done) => child.once("exit", (code, signal) => done(code ?? signal))) };
}

const isRunning = (pid: number): boolean => {
  try {
    return !/\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
};

const readText = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

/** The pids of what the command of `made` started, once all of it has. */
async function startedBy(made: MadeHost): Promise<number[]> {
  const files = ["grandchild", "stubborn", "orphan"].map((name) => join(made.directory, name));
  await until("the command to start all of it", () => readText(join(made.directory, "started")) !== "" && files.every((file) => readText(file).endsWith("\n")));
  return files.map((file) => Number(readText(file)));
}

async function assertNothingLeft(made: MadeHost, pids: readonly number[]): Promise<void> {
  assert.deepEqual(pids.filter(isRunning), []);
  await until("the lease and the ask to be gone", () => made.desk.leases().length === 0 && made.desk.waiting().length === 0);
}

/** A `budget run` on a host under pressure, once its ask waits. */
async function waitingHost() {
  const made = await host();
  made.world.state = PRESSED;
  return made;
}

/** A made-up host with a desk served on its socket, and what `budget run` of `script` needs to ask it. */
async function host(script = COMMAND) {
  const state = socketStateDirectory();
  const directory = fresh("run");
  writeFileSync(join(directory, "host.json"), JSON.stringify({ stateDir: state, clones: { fixture: directory } }));
  writeFileSync(join(directory, "command.sh"), script);
  const made = madeUpDesk();
  const served = await serveJobserver(jobserverSocket(state), made.desk);
  closedAfter(() => served.close());
  const environment_ = { ...environment(join(directory, "slots")), ATOMAUT_HOST: join(directory, "host.json"), ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined, ATOMAUT_RUN_UNIT: "" };
  const argv = [BUDGET, "run", "--name=probe", "--jobs=1", "--memory=1G", "--", "sh", join(directory, "command.sh"), directory];
  return { ...made, directory, environment_, argv };
}

const untilAsked = (made: MadeHost): Promise<void> => until("the ask to wait", () => made.desk.waiting().length === 1);

test("a signal to a `budget run` that waits ends it, and the desk holds no ask and no lease", SKIP, async () => {
  const made = await waitingHost();
  const { child, exit } = run(made, "ignore");
  await untilAsked(made);
  child.kill("SIGINT");
  assert.equal(await exit, "SIGINT");
  await assertNothingLeft(made, []);
});

test("a `budget run` that waits gives up its ask when its pipe has no reader left, though it writes nothing more", SKIP, async () => {
  const made = await waitingHost();
  const { exit, cut } = runPiped(made);
  await untilAsked(made);
  cut();
  assert.equal(await exit, 130);
  await assertNothingLeft(made, []);
});

test("a `budget run` whose grant cannot be written to its socket, which says nothing before, ends its command and answers 130", SKIP, async () => {
  const made = await waitingHost();
  const { child, exit } = run(made, "pipe");
  await untilAsked(made);
  child.stdout?.destroy();
  child.stderr?.destroy();
  made.world.state = CALM;
  made.desk.sweep();
  assert.equal(await exit, 130);
  await assertNothingLeft(made, []);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`${signal} to a \`budget run\` that runs ends all its command started, what ignores it and what has lost its parent too`, SKIP, async () => {
    const made = await host();
    const { child, exit } = run(made, "ignore");
    const pids = await startedBy(made);
    child.kill(signal);
    await exit;
    await assertNothingLeft(made, pids);
  });
}

test("a `budget run` that runs ends all its command started when its pipe has no reader left, and answers 130", SKIP, async () => {
  const made = await host();
  const { exit, cut } = runPiped(made);
  const pids = await startedBy(made);
  await pause(LOOKS_MS);
  assert.deepEqual(pids.filter(isRunning), pids, "a pipe with a reader is not lost");
  cut();
  assert.equal(await exit, 130);
  await assertNothingLeft(made, pids);
});

test("a command that ends by itself keeps its status, and what it left running is not touched", SKIP, async () => {
  const made = await host('sleep 30 > /dev/null 2>&1 &\necho $! > "$1/left"\nexit 7\n');
  const { exit } = run(made, "ignore");
  assert.equal(await exit, 7);
  const left = Number(readText(join(made.directory, "left")));
  assert.equal(isRunning(left), true);
  process.kill(left, "SIGKILL");
});

test("a `budget run` that a signal ends before it started its command is a stop for who started it, not a refusal", SKIP, async () => {
  const made = await waitingHost();
  const marking = { markerEnv: "ATOMAUT_LEASED_START", env: made.environment_ };
  const going = startUnderBudget(["budget", ...made.argv.slice(1)], marking);
  await untilAsked(made);
  process.kill(present(made.desk.waiting()[0].pid, "the pid of the budget run"), "SIGKILL");
  assert.deepEqual(await going, { kind: "ran", code: 137 });
});

test("a command that had to be killed after an interrupt answers as the interrupt, and no kill is explained", SKIP, async () => {
  const made = await host('trap "" INT\necho started > "$1/started"\nfor turn in $(seq 120); do sleep 1; done\n');
  const { child, exit } = run(made, "pipe");
  let said = "";
  child.stderr?.on("data", (text) => { said += text; });
  await until("the command to start", () => readText(join(made.directory, "started")) !== "");
  child.kill("SIGINT");
  assert.equal(await exit, 130);
  assert.doesNotMatch(said, /was killed/);
});

/** A command that, interrupted, takes a second to clean up and then ends with status 3. */
const CLEANS_UP = 'trap \'sleep 1; echo cleaned > "$1/cleaned"; exit 3\' INT\necho started > "$1/started"\nfor turn in $(seq 120); do sleep 1 & wait; done\n';
/** A command that ends at once, with status 3, when interrupted. */
const ENDS_AT_ONCE = 'trap \'exit 3\' INT\necho started > "$1/started"\nfor turn in $(seq 120); do sleep 1 & wait; done\n';

const untilStarted = (made: MadeHost): Promise<void> => until("the command to start", () => readText(join(made.directory, "started")) !== "");

test("what is interrupted has its time to clean up", SKIP, async () => {
  const made = await host(CLEANS_UP);
  const { child, exit } = run(made, "ignore");
  await untilStarted(made);
  child.kill("SIGINT");
  assert.equal(await exit, 3);
  assert.equal(readText(join(made.directory, "cleaned")), "cleaned\n");
});

test("what ends at once is not waited for: the lease is back well before the grace is over", SKIP, async () => {
  const made = await host(ENDS_AT_ONCE);
  const { child, exit } = run(made, "ignore");
  await untilStarted(made);
  const interruptedAt = Date.now();
  child.kill("SIGINT");
  assert.equal(await exit, 3);
  assert.ok(Date.now() - interruptedAt < BEFORE_THE_GRACE_IS_OVER_MS, `took ${Date.now() - interruptedAt} ms`);
});

test("lost output answers 130 whatever status the command ends with", SKIP, async () => {
  const made = await host(ENDS_AT_ONCE);
  const { exit, cut } = runPiped(made);
  await untilStarted(made);
  cut();
  assert.equal(await exit, 130);
});

/** A command that becomes a program which never reaps the child it left to end. */
const LEAVES_UNREAPED = 'sleep 0.2 &\necho started > "$1/started"\nexec sleep 60\n';

test("a process that has ended and is not reaped is not waited for", SKIP, async () => {
  const made = await host(LEAVES_UNREAPED);
  const { child, exit } = run(made, "ignore");
  await untilStarted(made);
  await pause(LOOKS_MS);
  const interruptedAt = Date.now();
  child.kill("SIGINT");
  await exit;
  assert.ok(Date.now() - interruptedAt < BEFORE_THE_GRACE_IS_OVER_MS, `took ${Date.now() - interruptedAt} ms`);
});
