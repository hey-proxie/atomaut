/**
 * A command run with no slot, this process's signals sent on to it.
 */
import { type ChildProcess, spawn } from "node:child_process";

import { SIGNALS } from "../suite-slot-interrupts.ts";
import type { StopHanding } from "../suite-slot-interrupts.types.ts";
import type { RunAsIsOptions } from "../suite-slots.types.ts";
import { exitStatus } from "./exit-status.ts";

/**
 * @param run @returns {Promise<number>}
 * @param run.command the string
 * @param run.args the list of string
 * @param run.env the Record
 * @param run.cwd the string
 * @param run.output the literal or literal
 */
export function runAsIs({ command, args, env, cwd, output }: RunAsIsOptions): Promise<number> {
  return new Promise((settle, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: output });
    const stopForwarding = forwardSignals(child);
    child.on("error", (cause) => { stopForwarding(); fail(cause); });
    child.on("close", (code, signal) => { stopForwarding(); settle(exitStatus(code, signal)); });
  });
}

/** Send this process's signals on to `child`, until the answer is called. */
function forwardSignals(child: ChildProcess): StopHanding {
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  for (const signal of SIGNALS) process.on(signal, forward);
  return () => { for (const signal of SIGNALS) process.off(signal, forward); };
}
