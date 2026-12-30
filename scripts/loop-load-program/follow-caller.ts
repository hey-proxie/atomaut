/**
 * An instance that leads a group of its own still ends with its caller.
 */

import type { ChildProcess } from "node:child_process";

import { signalGroup } from "../../src/lib/processes/stop-child.ts";
import type { SignalHandler,Unfollow } from "./follow-caller.types.ts";

/** The signals that end a caller by default, and that reached the instance too while it shared the caller's group and terminal. */
const CALLER_ENDING_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Keeps the instance, which leads a group of its own, ending with its caller, as it did in the caller's group: a signal that ends the caller (a person's Ctrl-C, a closed terminal, a
 * runner's SIGTERM) is passed to the instance's group, which shuts down as it would have, and the caller then ends of it as it would have; a caller that exits without stopping the
 * instance (a script that throws) sends its group SIGTERM. Answers how to stop following, which `stop` does. A SIGKILL of the caller reaches neither, as before.
 * A signal nothing else handles is sent to the caller again, so the caller ends as it would have without this handler.
 * @param instance the instance's child process
 */
export function followCaller(instance: ChildProcess): Unfollow {
  const pgid = instance.pid;
  if (pgid === undefined) return () => undefined;
  return followGroupOf(pgid);
}

function followGroupOf(pgid: number): Unfollow {
  const onExit = (): void => { signalGroup(pgid, "SIGTERM"); };
  const handlers = CALLER_ENDING_SIGNALS.map((signal) => [signal, groupEnderOf(pgid, signal, () => unfollow())] as const);
  const unfollow = (): void => {
    process.removeListener("exit", onExit);
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
  };
  process.once("exit", onExit);
  for (const [signal, handler] of handlers) process.once(signal, handler);
  return unfollow;
}

function groupEnderOf(pgid: number, signal: NodeJS.Signals, unfollow: Unfollow): SignalHandler {
  return (): void => {
    unfollow();
    signalGroup(pgid, signal);
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
}
