/**
 * Where the suite slots are, and what the files and marks there are called.
 */
import { join } from "node:path";

/**
 * The one place every caller on the host can write, which is why the slots live there: a reviewer's `codex sandbox` with `writable_roots = ["/tmp"]` has a read-only home, so slots under
 * `~/.cache` refused it (`Read-only file system`, a11ign/a11ign#3935, found on #3932). A LITERAL `/tmp`, never `os.tmpdir()`: that honours `TMPDIR`, and a caller that points `TMPDIR` at a private
 * directory (a sandbox must) would get a private slot directory and so a limit of its own, which is the one thing the slots exist to prevent.
 */
const SHARED_TMP = "/tmp";

/**
 * What {@link SLOT_ENV} holds, and the logs say in the column of a slot, for a run of a few named test files, which takes no slot (HEY-552).
 */
export const NAMED_RUN = "named";

/** A slot's lock file, its number captured. */
export const LOCK_FILE = /^slot-(\d+)\.lock$/;

/** Set in the environment of a command that is running in a slot, to the slot's number: how a script that re-runs itself under a slot knows it already is. */
export const SLOT_ENV = "ATOMAUT_SUITE_SLOT";
/** Names the directory holding the slots, for a test or an operator; by default a directory under `/tmp` (`slotDirectory`). */
export const SLOT_DIR_ENV = "ATOMAUT_SUITE_SLOT_DIR";

/**
 * The directory holding the slots: the SAME path for every caller on the host, whatever its `HOME`, `XDG_CACHE_HOME` or `TMPDIR`, because a path that varies with them is a limit per caller and
 * not per host (#3536). Per user (the uid in the name) so one user's directory, made 0700, cannot refuse another's; the agent host runs everything as one.
 * @param environment @returns {string}
 */
export function slotDirectory(environment: Record<string, string | undefined> = process.env): string {
  const override = environment[SLOT_DIR_ENV];
  if (override) return override;
  return join(SHARED_TMP, `agent-org-suite-slots-${process.getuid?.() ?? "shared"}`);
}
/** The record of runs that had to wait, inside the slot directory: one tab-separated line per wait, appended when the waiter gets its slot. */
export const WAITS_LOG = "waits.log";
/** The record of every run that took a slot: ISO time, slot, pid, slots held then, suites running outside a slot then, label. */
export const RUNS_LOG = "runs.log";
/** The record of runs ended for holding a slot too long (HEY-147): ISO time, pid, milliseconds held, slot, label. The holder of `suite-slot-hold.ts` writes the same line from `sh`. */
export const OVERRUNS_LOG = "overruns.log";
/** The record of runs ended for doing nothing (HEY-506), with the columns of {@link OVERRUNS_LOG}; written by the watch from `sh`. */
export const IDLE_ENDS_LOG = "idle-ends.log";
/** The record a process keeps in the slot directory while it waits for a lease of the board, `on-lease-<pid>` (HEY-506): its start time, so a later process with its pid is not taken for it. */
export const ON_LEASE_PREFIX = "on-lease-";
/** The record a waiting run keeps in the slot directory while it waits, `waiting-<pid>` (HEY-244): when it began, the process's start time and its label. */
export const WAITING_PREFIX = "waiting-";
/** The `$0` of the shell that holds a slot for the process that started it: how that process is told apart from one that holds none. */
export const HOLDER_NAME = "suite-slot-hold";

/** The lock file of slot `index` in `directory`. */
export const lockFileOf = (directory: string, index: number): string => join(directory, `slot-${index}.lock`);
