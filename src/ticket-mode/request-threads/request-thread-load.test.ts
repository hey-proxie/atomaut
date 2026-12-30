/**
 * The held call returns only when this test opens its gate, after every read is answered, so a read that came back was answered while the board thread was held, whatever the runner's speed.
 * The late writer writes only once the `stopped` file exists, so a writer still alive after `stop()` would write into a directory the test's cleanup removes.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { HOLD_LOG } from "../../../scripts/loop/loop-load-program.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import type { Throwaway } from "../../../scripts/loop-load-program/instance.types.ts";
import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import type { Health } from "../../../scripts/loop-load-program/reads.types.ts";
import { BOARD_THREAD_ROUTES, ROUTES } from "../../../scripts/loop-load-program/routes.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";
import { isRunning } from "../../lib/processes/stop-child.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { RequestHealthView } from "../instance-health/health-route.types.ts";
import type { PausedQueue, RoundAnswerOptions } from "./request-thread-load.types.ts";

const ROUNDS = 3;
/** The routes the request thread answers itself: every GET route but the ones the board thread answers. */
const LOCAL_ROUTES = ROUTES.filter((route) => !BOARD_THREAD_ROUTES.includes(route));
const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "bin.ts");
/** The `gh` calls the log at `log` holds, one line of arguments each: none before its file is written. */
const callsIn = (log: string): string[] => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
/** A board that starts the same programs on a slow host as on a fast one (HEY-539): quiet, so its sweeps and checks do not come round again, and passing only when a test asks, so no timer starts more the longer it lives. */
const STILL = { quiet: true, passes: "asked" } as const;
/** How long the stand-in's held call lasts before it cuts itself, in ms (`HOLD_LIMIT_S` in `scripts/loop/loop-load-hold.ts`): the test's reads are made inside it. */
const HELD_CALL_LIMIT_MS = 5000;

/** The held board thread's answers, then, once that board's own programs have ended, the refusal of a second instance on `instance`'s port. */
async function assertHeldThenSecondInstancesRefused(instance: Throwaway): Promise<void> {
  await assertCleanStartAndHeldBoardThreadAnswers(instance);
  await settled(instance, "started");
  await assertSecondInstancesRefused(instance.env);
}

async function assertCleanStartAndHeldBoardThreadAnswers(instance: Throwaway): Promise<void> {
  await waitFor("the instance's output saying where it listens", () => instance.output().includes("ticket mode instance:"));
  assert.doesNotMatch(instance.output(), /gh wrapper/, "HEY-67: the start-up check of the gh wrapper passed, and it is awaited before the instance listens");
  await assertHeldBoardThreadAnswers(instance);
}

async function assertHeldBoardThreadAnswers(instance: Throwaway): Promise<void> {
  const holdLog = join(instance.dir, HOLD_LOG);
  instance.holdBoardThread();
  await waitFor("a synchronous call holding the board thread", () => callsIn(holdLog).includes("held"));
  const healths: Health[] = [];
  await assertRoundsAnsweredWhileHeld(instance.port, holdLog, healths);
  assertSplitLoops(healths);
  await assertWriteAnsweredAfterRelease(instance, holdLog);
}

async function assertRoundsAnsweredWhileHeld(port: number, holdLog: string, healths: Health[]): Promise<void> {
  const heldAt = Date.now();
  for (let round = 0; round < ROUNDS; round += 1) await assertRoundAnswered({ port, holdLog, round, healths });
  assert.ok(Date.now() - heldAt < HELD_CALL_LIMIT_MS, `the reads took ${Date.now() - heldAt} ms, longer than the held call may run`);
}

async function assertRoundAnswered({ port, holdLog, round, healths }: RoundAnswerOptions): Promise<void> {
  const reads = await Promise.all(LOCAL_ROUTES.map(async (route) => [route, await timedRead(port, route)] as const));
  for (const [route, read] of reads) {
    assert.notEqual(read.status, 0, `${route} was answered while the board thread was held`);
    if (route === "/api/health") healths.push(JSON.parse(read.body) as Health);
  }
  assert.deepEqual(callsIn(holdLog), ["held"], `round ${round + 1} was answered before the held call returned`);
}

function assertSplitLoops(healths: Health[]): void {
  const split = healths as RequestHealthView[];
  assert.ok(split.every((health) => health.loop.requests !== undefined && health.loop.board !== undefined), "the health names both threads' loops");
  assert.equal(new Set(split.map((health) => health.loop.board.at)).size, 1, "the board thread posted no snapshot while the reads were answered (it was held by the stand-in's synchronous call: if that call did not hold it, this is where that shows): every health carries the one snapshot's reading");
  assert.deepEqual(split.map((health) => health.requestThreadSyncCalls).filter((calls) => calls !== 0), [], "no synchronous spawn on the request thread");
}

async function assertWriteAnsweredAfterRelease(instance: Throwaway, holdLog: string): Promise<void> {
  const paused = fetch(`http://127.0.0.1:${instance.port}/api/paused`, { method: "POST", headers: { "x-ticket-token": instance.key }, body: JSON.stringify({ paused: true }) });
  instance.releaseGh();
  const pausedAnswer = await paused;
  assert.equal(pausedAnswer.status, 200, "a write is forwarded to the board thread, and answered when it is free");
  assert.deepEqual(callsIn(holdLog), ["held", "released"], "the write was answered only after the held call returned");
  const queueRead = await timedRead(instance.port, "/api/queue");
  const queue = JSON.parse(queueRead.body) as PausedQueue;
  assert.equal(queue.paused, true, "the next read shows the write: the board thread posts its snapshot before it answers");
}

async function assertSecondInstancesRefused(environment: NodeJS.ProcessEnv): Promise<void> {
  await assertSecondInstanceRefused(environment, 2);
  await assertSecondInstanceRefused({ ...environment, ATOMAUT_REFUSED_EXIT: "0" }, 0);
}

test("while a synchronous call holds the board thread, every read the request thread answers is answered before that call returns, a write lands once it does, and the request thread spawns nothing synchronously", { timeout: 240_000 }, async () => {
  const instance = await startThrowawayInstance(temporaryDirectory("request-thread-load-"), { ...STILL, gated: true, holdsBoardThread: true });
  try {
    await assertHeldThenSecondInstancesRefused(instance);
  } finally {
    await instance.stop();
  }
});

/**
 * A second `atomaut ticket:serve` in `env`, whose port the first one holds: it exits `expected`, says why, and does not start its request thread again. Under launchd it exits 0, so no service manager restarts it.
 * @param environment the environment the second instance starts with
 * @param expected the exit code it must end with
 */
async function assertSecondInstanceRefused(environment: NodeJS.ProcessEnv, expected: number): Promise<void> {
  const second = spawn(process.execPath, [BIN, "ticket:serve"], { env: environment, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  second.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  const code = await new Promise<number | null>((done) => { second.on("exit", done); });
  assert.equal(code, expected, stderr);
  assert.match(stderr, /the request thread cannot listen on 127\.0\.0\.1:\d+: listen EADDRINUSE/);
  assert.doesNotMatch(stderr, /started again/, "it is not started again");
}

/**
 * Waits for every program the board started to have ended: one stopped sooner has started fewer, by as many as the machine was slow (HEY-539).
 * @param instance the board
 * @param when before its pass, or after it
 */
const settled = (instance: Throwaway, when: "started" | "passed"): Promise<void> => waitFor(`the board having ${when} and settled`, () => instance.hasSettled(when));

async function assertBoardThreadFreeWhileListingHeld(instance: Throwaway): Promise<void> {
  instance.startPass();
  await waitFor("the tick's herdr agent list", () => callsIn(instance.herdrLog).some((call) => call.includes("agent list")));
  const snapshots = new Set<number>();
  await waitFor("the board thread posting its snapshot again while the listing is held", async () => {
    const healthRead = await timedRead(instance.port, "/api/health");
    const health = JSON.parse(healthRead.body) as RequestHealthView;
    snapshots.add(health.loop.board.at);
    return snapshots.size >= 3;
  });
  assert.deepEqual(callsIn(instance.ghDoneLog), [], "and the listing is still held: the board thread was free, not the listing done");
  instance.releaseGh();
  await settled(instance, "passed");
}

test("A11-282: while the tick's herdr listing is held, the board thread goes on: a synchronous listing would have held it, and its snapshot would not move", { timeout: 240_000 }, async () => {
  const instance = await startThrowawayInstance(temporaryDirectory("request-thread-listing-"), { ...STILL, gated: true });
  try {
    await assertBoardThreadFreeWhileListingHeld(instance);
  } finally {
    await instance.stop();
  }
});

async function stopAfterWriterStarts(instance: Throwaway): Promise<number> {
  try {
    return await writerStartedBy(instance);
  } finally {
    await instance.stop();
  }
}

async function writerStartedBy(instance: Throwaway): Promise<number> {
  const pidFile = placeLateWriter(instance.dir);
  await settled(instance, "started");
  instance.startPass();
  await waitFor("the instance starting the late writer", () => existsSync(pidFile));
  const writer = Number(readFileSync(pidFile, "utf8"));
  assert.ok(isRunning(writer), "the late writer runs while the instance does");
  await settled(instance, "passed");
  return writer;
}

/**
 * Puts in place a stand-in `herdr` that, on the tick's next call, starts in the background a writer that waits for `stopped` and then writes into the state folder, and records the writer's pid in the file it answers.
 * It then answers as the stand-in it replaces. It is herdr's because every pass asks herdr on every host, and the service manager only on Linux.
 * The writer polls for at most a minute, so a run that fails here leaves it behind for no longer than that.
 * It holds none of the stand-in's output, so the tick's call returns at once.
 * The stand-in is renamed into place, not written over, since the tick may be running the one it replaces.
 * @param directory the instance's own directory, where the stand-in and the state folder go
 */
function placeLateWriter(directory: string): string {
  const [script, pidFile, stopped, late] = [join(directory, "late-writer.sh"), join(directory, "late-writer.pid"), join(directory, "stopped"), join(directory, "state", "late-writer", "wrote")];
  writeFileSync(script, `i=0\nwhile [ ! -e '${stopped}' ] && [ "$i" -lt 1200 ]; do sleep 0.05; i=$((i + 1)); done\nmkdir -p '${dirname(late)}' && echo late > '${late}'\n`);
  const [herdr, asked, standIn] = [join(directory, "stub", "herdr"), join(directory, "stub", "herdr.asked"), join(directory, "herdr.next")];
  copyFileSync(herdr, asked);
  writeFileSync(standIn, `#!/bin/sh\n[ -e '${pidFile}' ] || { sh '${script}' < /dev/null > /dev/null 2>&1 & echo $! > '${pidFile}.next' && mv '${pidFile}.next' '${pidFile}'; }\nexec '${asked}' "$@"\n`, { mode: 0o755 });
  renameSync(standIn, herdr);
  return pidFile;
}


test("A11-449: once stop() resolves, no process the instance started is left to write under its directory", { timeout: 240_000 }, async () => {
  const instance = await startThrowawayInstance(temporaryDirectory("request-thread-stop-"), STILL);
  const writer = await stopAfterWriterStarts(instance);
  writeFileSync(join(instance.dir, "stopped"), "");
  assert.equal(isRunning(writer), false, `the instance's process ${writer} outlived stop(), and writes to ${join(instance.dir, "state")} after it`);
});
