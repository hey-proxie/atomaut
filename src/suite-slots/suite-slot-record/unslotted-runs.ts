/**
 * Which live processes are test runs and typechecks, and which of them say that they are in a slot.
 *
 * A PROCESS'S `/proc/<pid>/environ` IS WHAT IT WAS STARTED WITH. A process that took a slot for itself sets `SLOT_ENV` afterwards, which that file never shows, so it is known
 * by the holder it started (`HOLDER_NAME`). Its workers and children do show the variable.
 */
import { basename } from "node:path";

import type { LiveProcess, UnslottedRun } from "../suite-slot-record.types.ts";
import { HOLDER_NAME, SLOT_ENV } from "./slot-folder.ts";

/** Where `HOLDER_NAME` sits in the holder's argv: `/bin/sh -c <script> <$0>`. */
const HOLDER_ARGV_INDEX = 3;
/** The script a `node` process runs when it is a test run or a typecheck. */
const RSTEST_SCRIPT = /\/rstest(\.js)?$/;
const TSC_SCRIPT = /\/tsc$/;

/** The processes of `table` by their parent's pid. */
export function byParent(table: Map<number, LiveProcess>): Map<number, LiveProcess[]> {
  const children = new Map<number, LiveProcess[]>();
  for (const live of table.values()) children.set(live.ppid, [...(children.get(live.ppid) ?? []), live]);
  return children;
}

/** Whether a process above `live` in `table` is itself a test run, whose count this one is part of. */
export function isInsideAnotherSuite(live: LiveProcess, table: Map<number, LiveProcess>): boolean {
  for (let above = table.get(live.ppid); above !== undefined; above = table.get(above.ppid)) {
    if (kindOf(above) === "rstest") return true;
  }
  return false;
}

/** What `live` runs, when it is a test run or a typecheck. `rstest list` runs no test. */
export function kindOf(live: LiveProcess): UnslottedRun["kind"] | null {
  if (!isNode(live)) return null;
  const at = live.argv.findIndex((argument) => RSTEST_SCRIPT.test(argument) || TSC_SCRIPT.test(argument));
  if (at < 1) return null;
  if (TSC_SCRIPT.test(live.argv[at])) return "tsc";
  return live.argv[at + 1] === "list" ? null : "rstest";
}

/** Whether one of `children` is the holder that took a slot for its parent. */
export function hasHolderChild(children: LiveProcess[]): boolean {
  return children.some((child) => child.argv[HOLDER_ARGV_INDEX] === HOLDER_NAME);
}

/** Whether `environ`, the text of a process's environment, says it is in a slot. One that cannot be read (another user's) is not evidence that it is in none. PURE. */
export function saysInSlot(environ: string): boolean {
  return environ === "" || environ.split("\0").some((entry) => entry.startsWith(`${SLOT_ENV}=`));
}

export function isNode(live: LiveProcess): boolean {
  return basename(live.argv[0] ?? "") === "node";
}
