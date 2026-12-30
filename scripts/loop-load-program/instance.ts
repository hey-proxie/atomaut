/**
 * A throwaway instance of this checkout: started, controlled through files in its folder, and stopped.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync,writeFileSync } from "node:fs";
import { join } from "node:path";

import { isGroupStopped } from "../../src/lib/processes/stop-child.ts";
import { BOARD_KEY, boardHoldIn, CHECKOUT, memoryBaseIn,PASS_SETTLED, PASS_START, removeEmptyMemoryBase, throwaway } from "../loop/loop-load-stand-ins.ts";
import { followCaller } from "./follow-caller.ts";
import type { SpawnedInstance, Starter, StartOptions, Stopper,StopperInput, Throwaway } from "./instance.types.ts";
import { OutputTail } from "./output-tail.ts";
import { freePorts } from "./ports.ts";
import type { PortPair } from "./ports.types.ts";
import { awaitAnswerOrExit } from "./start-wait.ts";

/** How many times a throwaway instance is started when its ports are taken: one clash is rare, and three in a row is no clash. */
const START_TRIES = 3;

/** How long a stopped throwaway instance has to exit on SIGTERM before it is killed. */
const STOP_GRACE_MS = 10_000;

/**
 * Starts this checkout's `ticket:serve` from a throwaway host in `directory`, and resolves once it answers. Throws when it exits first (by code or by signal) or does not answer within 60 s, saying which, with the last of its stdout and stderr. `gated` makes every `gh` call
 * wait until `releaseGh()`, so the sweeps' calls stay held for as long as the caller likes and no clock is involved; stopping the instance opens the gate too. `holdsBoardThread` loads the preload
 * that can hold the board thread with a synchronous call on demand (`holdBoardThread()`, `loop-load-hold.ts`): the board thread makes no such call of its own any more, so a test of what the request thread does while it is held makes it.
 */
/**
 * Starts the instance, on other ports when one it was given was taken between `freePort` letting it go and the instance listening on it. It leads a
 * group of its own, so `stop` waits for everything it starts, not for `bin.ts` alone.
 * @param directory the throwaway folder
 * @param options the start's options
 * @param options.gated whether every `gh` call waits until `releaseGh()`
 * @param options.holdsBoardThread whether the instance loads the preload that holds the board thread
 * @param options.quiet whether the instance makes no background checks and sees a calm host
 * @param options.passes `asked` for an instance that makes a pass only when `startPass()` asks
 */
export function startThrowawayInstance(directory: string, options: StartOptions = {}): Promise<Throwaway> {
  return onOtherPortsWhenTaken(async () => startOnPorts(directory, await freePorts(), options));
}

/**
 * What `start` gives, asked again while it fails because a port was taken, `START_TRIES` times in all. Any other failure is thrown at once.
 * @param start starts an instance on ports it picks itself
 * @param tries how many starts are left, this one with them
 */
export async function onOtherPortsWhenTaken<Started>(start: Starter<Started>, tries: number = START_TRIES): Promise<Started> {
  try {
    return await start();
  } catch (error) {
    if (tries <= 1 || !String(error).includes("EADDRINUSE")) throw error;
    return onOtherPortsWhenTaken(start, tries - 1);
  }
}

async function startOnPorts(directory: string, { port, uiPort }: PortPair, { gated = false, holdsBoardThread = false, quiet = false, passes }: StartOptions): Promise<Throwaway> {
  const gate = join(directory, "gh.gate");
  const ghDoneLog = join(directory, "gh.done.log");
  forgetLastStart([gate, ghDoneLog, join(directory, PASS_START), join(directory, PASS_SETTLED)]);
  const { env, ghLog, herdrLog } = await throwaway({ dir: directory, port, uiPort, hold: gated ? { kind: "gate", gate, doneLog: ghDoneLog } : { kind: "sleep" }, boardHold: holdsBoardThread ? boardHoldIn(directory) : null, quiet, passes });
  const releaseGh = () => { if (gated || holdsBoardThread) writeFileSync(gate, ""); };
  const controls = controlsOf(directory);
  const { instance, output, unfollow } = spawnInstance(env);
  const stop = stopperOf({ instance, env, releaseGh, unfollow });
  await awaitAnswerOrExit({ port, uiPort, instance, output, stop });
  return { port, key: BOARD_KEY, dir: directory, env, ghLog, herdrLog, ghDoneLog, releaseGh, ...controls, output: () => output.text(), stop };
}

/**
 * What a test asks of the board in `directory` while it runs, each through a file there that a preload reads or writes.
 * @param directory the throwaway folder
 */
export function controlsOf(directory: string): Pick<Throwaway, "holdBoardThread" | "startPass" | "hasSettled"> {
  const settled = join(directory, PASS_SETTLED);
  return {
    holdBoardThread: () => { writeFileSync(join(directory, "board-thread.start"), ""); },
    startPass: () => { writeFileSync(join(directory, PASS_START), ""); },
    hasSettled: (when) => existsSync(settled) && readFileSync(settled, "utf8") === when,
  };
}

/**
 * A start that failed was stopped, which opened its gate: the next one in the folder has to find it shut, and none of the calls that ended then.
 * @param files the gate, and the log of the calls that ended
 */
function forgetLastStart(files: readonly string[]): void {
  for (const file of files) rmSync(file, { force: true });
}

function spawnInstance(environment: NodeJS.ProcessEnv): SpawnedInstance {
  const instance: ChildProcess = spawn(process.execPath, [join(CHECKOUT, "src", "bin.ts"), "ticket:serve"], { env: environment, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const unfollow = followCaller(instance);
  const output = new OutputTail();
  instance.stdout?.on("data", (chunk: Buffer) => { output.append("stdout", chunk.toString()); });
  instance.stderr?.on("data", (chunk: Buffer) => { output.append("stderr", chunk.toString()); });
  return { instance, output, unfollow };
}

function stopperOf({ instance, env, releaseGh, unfollow }: StopperInput): Stopper {
  return async (): Promise<void> => {
    releaseGh();
    unfollow();
    if (await isGroupStopped(instance, STOP_GRACE_MS)) removeEmptyMemoryBase(memoryBaseIn(env));
    else process.stderr.write(`loop-load: a process of the instance's group ${instance.pid} is still there after it was killed\n`);
  };
}
