/** The gate's exit codes, the drain marker that stops it taking new work, and the check that this process is the gate itself. */
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { stateEntryPath } from "../../../host/host-config.ts";
import type { FileCheck } from "./tick-exit-and-drain.types.ts";

/**
 * FOUR STATES, AND THE POLARITY IS DELIBERATE.
 *
 * `0` is QUIET, matching `org-watch`, `stranded-branches` and `merge-guard`. The reason is not symmetry.
 * Under this polarity the predictable misuse -- `if work-gate.ts; then wake; fi` -- wakes EVERY session
 * on EVERY quiet tick, which is impossible to miss for more than one tick. Under the opposite polarity
 * the same mistake sleeps silently through a rate limit and nobody finds out for ten hours, which is the
 * 2026-09-08 outage this whole design exists to prevent. Choose the polarity whose misuse announces itself.
 *
 * `3` PARTIAL exists because this asks about several lanes at once (ADR 0037). One unreadable lane must
 * not void the other's orders and must not be reported as quiet either: the orders on stdout are real and
 * the lane that could not be read is NAMED on stderr.
 *
 * `4` PACED is PARTIAL's twin for a tick whose ONLY unread lanes were skipped BY DESIGN (`gate.graphqlPacing`, or no event named the repository):
 * nothing was refused, so the tick must not say a lane "could not be read" (agent-org#1414). A single refused lane is still `3`.
 */
export const EXIT = { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 };

/** Where the drain marker lives. `touch` it to open a window; `rm` it to close one. */
export const DRAIN_MARKER = stateEntryPath("drain");

/**
 * Is the org draining -- finishing what is in flight and taking on nothing new?
 *
 * A MARKER FILE, NOT A FLAG OR AN ENV VAR, because of who has to operate it. Turning a window on and
 * off is `touch` and `rm` over ssh; a systemd `Environment=` line is an edit plus a `daemon-reload`,
 * and a CLI flag would have to be threaded through the unit file to reach the tick at all. It also
 * survives a restart and can be READ by anyone wondering why the queue went quiet, which an env var
 * inside a transient unit cannot.
 *
 * It sits beside the wake ledger deliberately: one directory holds the org's runtime state.
 * @param path the marker file to look for, the drain marker by default
 * @param isPresent tells whether a file is there, `existsSync` by default
 */
export function draining(path: string = DRAIN_MARKER, isPresent: FileCheck = existsSync) {
  return isPresent(path);
}

/**
 * Is this process the gate (`work-gate.ts`)? The same test `tick.ts` makes (`runningAsGate`) and `work-gate.ts` makes of itself: importing this file is not running a tick.
 * Where the entry point cannot be resolved (`node -e`, a REPL), it is never the gate.
 */
export function isGateProcess(): boolean {
  return process.argv[1] !== undefined && isGateEntry(process.argv[1]);
}

function isGateEntry(entry: string): boolean {
  try {
    return pathToFileURL(realpathSync(entry)).href === new URL("../../../work-gate.ts", import.meta.url).href;
  } catch {
    return false;
  }
}
