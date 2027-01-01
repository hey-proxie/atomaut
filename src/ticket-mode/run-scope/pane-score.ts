// @ts-check
/**
 * The score the board raises a pane's process to (HEY-141). A command that holds itself to a memory limit, in a scope of its own, sets the order in which the kernel ends its processes there, so that a browser's tab
 * goes before the test runner that drives it. A raise to a pane's score would undo that order (HEY-673), so in such a scope the raise stops at {@link SPARED_OOM_SCORE}.
 */
import { attempt } from "../../lib/attempt.ts";
import type { ScopeSeams } from "./scope.types.ts";

/** A pane's processes, a run's among them, are killed before the board's services (100) and before any other user process (200). */
export const PANE_OOM_SCORE = 500;

/** The floor in a command's own limited scope: a process at it is still killed before the board's services (100), and after a browser's tab (300) of a similar size. */
const SPARED_OOM_SCORE = 200;

/** A scope the board makes, whose order against the rest of the host is the board's to set. */
const BOARD_SCOPE = /^agent-org-run-/;

/** The score to raise a process in `cgroup` to, reading the cgroup's limit with `read`. A limit that cannot be read is none. */
export function paneScoreIn(read: ScopeSeams["read"], cgroup: string | null): number {
  if (cgroup === null || !isOthersScope(cgroup)) return PANE_OOM_SCORE;
  return hasMemoryLimit(read, cgroup) ? SPARED_OOM_SCORE : PANE_OOM_SCORE;
}

/** Whether `cgroup` is a scope that the board did not make. PURE. */
const isOthersScope = (cgroup: string): boolean => cgroup.endsWith(".scope") && !BOARD_SCOPE.test(cgroup.slice(cgroup.lastIndexOf("/") + 1));

/** Whether the `memory.max` of `cgroup`, read with `read`, is a number: the kernel writes `max` for none. */
function hasMemoryLimit(read: ScopeSeams["read"], cgroup: string): boolean {
  const limit = attempt(() => read(`/sys/fs/cgroup${cgroup}/memory.max`));
  return limit.ok && /^\d+$/.test(limit.value.trim());
}
