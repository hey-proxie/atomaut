/** Whether the work tick runs the self-test: the release, what it changed, and the back-off. */
import { fileURLToPath } from "node:url";

import { gitIn } from "../../lib/versions/tool-version.ts";
import type { ChangedFilesSeam, DueDecision, DueInput, DueQuery } from "./due.types.ts";
import { RETRY_AFTER_MS } from "./selftest-state.ts";

/**
 * Paths whose change in a release makes the chairman's path worth walking again: the messaging code, the queue's writer (`prompt-session`) and its reader (`wake`, whose tick drains
 * the queue, so the "seat" stage depends on it), the roster's readers. Tests do not ship, so they do not count. `wake` is the wide one: measured with `git diff --name-only` over the
 * 12 release intervals v0.46.1 to v0.49.2, it changed in 3 and the narrower four paths in 2 (the 3 share one), so it costs one extra seat turn in about twelve releases.
 * A PATTERN AND NOT A LIST OF FILE NAMES, because `converse.test.ts` scans this directory for any non-comment line that names the queue's modules, and this is data about a diff, not a path to a worker.
 */
export const MESSAGING_PATH = /^src\/(messaging\/|herdr-agents\/|(sessions\/prompt-session|agents\/herdr-agents|project\/project-roles)\.ts$)/;

const TEST_FILE = /\.test\.(mjs|ts)$/;

export function dueSinceLastPass({ state, current, changedFiles, at }: DueInput) {
  const files = filesChangedBetween(state.lastPassed, current, changedFiles);
  return selftestDue({ lastPassed: state.lastPassed, current, changedFiles: files, pending: false, lastAttemptAt: state.lastAttemptAt, now: at });
}

/**
 * The files changed between the last passing version and the current one, `null` when either is not known or the comparison names none.
 * @param lastPassed the version the last run passed at, `null` when there was none
 * @param current the current tool version, `null` when it could not be read
 * @param changedFiles the caller's seam for the comparison, the repository's own files when it is not given
 */
function filesChangedBetween(lastPassed: string | null, current: string | null, changedFiles: ChangedFilesSeam = repositoryFilesChanged): string[] | null {
  if (lastPassed === null || current === null) return null;
  return changedFiles(lastPassed, current);
}

/**
 * The repository's own comparison: the files that changed between two versions, read from this package's tree.
 * @param lastPassed the older version
 * @param current the newer version
 */
function repositoryFilesChanged(lastPassed: string, current: string): string[] | null {
  return filesChanged(fileURLToPath(new URL("../..", import.meta.url)), lastPassed, current);
}

/**
 * WHETHER THE TICK RUNS THE SELF-TEST, a pure function of what it is told. `changedFiles` is `git diff --name-only <lastPassed> <current>`, or null when that could not be read:
 * not-knowing is a reason to run and never a reason not to. `settled` says the answer cannot change for this version (it passed, or it changed no messaging path), so the tick may
 * remember it and stop asking; a no-run for any other reason (a run waiting for the seat, a back-off) is not settled.
 * @param options the release state and the clock
 * @param options.lastPassed the last version that passed, or null when there was none
 * @param options.current the current release version, or null when there is none
 * @param options.changedFiles the files changed between them, or null when that cannot be read
 * @param options.pending whether a run is waiting for the seat
 * @param options.lastAttemptAt when the last run was attempted, or null
 * @param options.now the current time in ms
 */
export function selftestDue({ lastPassed, current, changedFiles, pending, lastAttemptAt, now }: DueQuery): DueDecision {
  if (current === null) return { run: false, settled: false, reason: "the checkout is at no release tag, so there is no release to check" };
  if (pending) return { run: false, settled: false, reason: "a run is waiting for the seat to take its entry" };
  if (lastPassed === current) return { run: false, settled: true, reason: `${current} already passed` };
  if (lastPassed !== null && changedFiles !== null && !isMessagingChange(changedFiles)) return { run: false, settled: true, reason: `${lastPassed} to ${current} touches no messaging path` };
  if (lastAttemptAt !== null && now - lastAttemptAt < RETRY_AFTER_MS) return { run: false, settled: false, reason: "the last run was red and its back-off has not passed" };
  if (lastPassed === null) return { run: true, settled: false, reason: `no run is recorded as passed, so ${current} is checked` };
  return { run: true, settled: false, reason: changedFiles === null ? `the change from ${lastPassed} could not be read` : `${lastPassed} to ${current} touches a messaging path` };
}

/**
 * Whether some shipped file under a messaging path changed.
 * @param files the changed files, as `git diff --name-only` names them
 */
export function isMessagingChange(files: readonly string[]): boolean {
  return files.some((file) => !TEST_FILE.test(file) && MESSAGING_PATH.test(file));
}

/**
 * The files that changed between two versions in the repository at `git`, or null when that cannot be read. An unknown tag (pruned, never fetched) is
 * "could not determine", which `selftestDue` answers by running.
 * @param git the repository's directory
 * @param lastPassed the older version
 * @param current the newer version
 */
function filesChanged(git: string, lastPassed: string, current: string): string[] | null {
  try {
    return gitIn(git)(["diff", "--name-only", lastPassed, current]).split("\n").filter(Boolean);
  } catch {
    return null;
  }
}
