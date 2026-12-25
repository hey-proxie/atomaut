// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a test helper over `@hey-proxie/toolchain/lib/git-sandbox`; it spawns `git` only through the sandbox that helper makes
/**
 * (A11-301) `withGitSandbox` THAT WAITS OUT A LATE WRITER AND NEVER STARTS THE USUAL ONE.
 *
 * CI named `SandboxNotRemovedError` twice in an hour (2026-10-26, runs 40382975143 and 40385719656) on `region-paths-checkout.test.ts`, a file that
 * touches nothing the failing pull requests changed: the sandbox's removal returned and the directory was there. `rmSync` does not do that by itself
 * (a writer racing its scan makes it THROW, measured on Node 24.21.0), so something wrote into the tree after the scan and put the directory back.
 * The same file left one `a11y-git-sandbox-*` behind on 2026-10-11 and 2026-10-13 (#1400), and `row-claim-one-row.test.ts` (#2606) names the probable
 * writer: `git commit` forks a DETACHED `git maintenance run --auto --detach`, which nothing the test awaits.
 *
 * What was NOT established: that child was not seen writing into a removed sandbox, and the failure did not reproduce here (80 runs of the file,
 * 50 of them with 10 CPU hogs on 4 cores). So this is two defences, not a proven fix; the cause of the next occurrence is named by `describeSurvivor`.
 *
 *   1. THE WRITER IS NOT STARTED: every sandbox repository is made with `maintenance.auto=false` and `gc.auto=0`, before the test's first commit.
 *   2. A WRITER THAT IS RUNNING IS WAITED FOR: the removal is run again, whole, until the directory is gone and has stayed gone for `SETTLE_MS`
 *      (`rmSync`'s own `maxRetries` re-runs only the final `rmdir`, so a file made after the scan keeps it failing; see `row-claim-one-row.test.ts`).
 *      The settle is a heuristic and not a proof: a writer that is descheduled for longer than `SETTLE_MS` (CI's first version of the test for this saw one, on a
 *      runner loaded with four test runs) is not seen. A directory that is still there after `ATTEMPTS` tries is left for the toolchain helper to refuse with its own `SandboxNotRemovedError`,
 *      after this module has printed what was in it. Nothing is swallowed.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { attempt } from "./attempt.ts";
import type { RemovalPlan, RemovalRounds, RemovalStep, RemoveDirectory, SandboxBody } from "./git-sandbox.types.ts";
import { withGitSandbox as toolchainWithGitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";
import type { GitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";
export {type GitSandbox} from "@hey-proxie/toolchain/lib/git-sandbox";

export { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-sandbox";


/** How many times the whole removal is run, and the pause between runs. Two seconds in all, against a writer that is a `git` process of milliseconds. */
const ATTEMPTS = 20;
const PAUSE_MS = 100;
/** How long a removed directory must stay removed before the removal counts as done. */
const SETTLE_MS = 25;
/** How many of a survivor's entries the report names, and the size of the int32 `Atomics.wait` sleeps on. */
const ENTRIES_NAMED = 12;
const SLEEP_CELL_BYTES = 4;
/** What `rmSync` throws while something is still writing into the tree, or holds a file in it: worth running again. Any other code is a real refusal. */
const TRANSIENT = new Set(["ENOTEMPTY", "EBUSY", "EPERM"]);

const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(SLEEP_CELL_BYTES)), 0, 0, ms); };

const removeTree = (directory: string): void => rmSync(directory, { recursive: true, force: true });

/**
 * `withGitSandbox` from the toolchain, over a repository that never maintains itself and whose removal waits for a late writer.
 * `root` is the toolchain helper's own, and is left at its default unless a test points it at a decoy.
 * @param body the test's body, given the sandbox repository
 * @param root the folder the sandbox is made in; the toolchain helper's own unless a test points it at a decoy
 * @param plan how the removal runs, a seam for a test
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- callers pass the root and the plan positionally, as the toolchain helper they wrap does
export function withGitSandbox<T>(body: SandboxBody<T>, root?: string, plan: RemovalPlan = {}): T {
  return toolchainWithGitSandbox(
    (sandbox) => {
      sandbox.run(["config", "maintenance.auto", "false"]);
      sandbox.run(["config", "gc.auto", "0"]);
      return body(sandbox);
    },
    root,
    { remove: (directory) => removeUntilSettled(directory, plan) },
  );
}

/**
 * Removes `directory`, running the whole removal again while it is not gone, and returns when it has been gone for `settleMs`. Throws the removal's own error when
 * that error is not transient; when the directory outlives every attempt it returns, so that the caller's own existence check is the one that refuses.
 * @param directory the sandbox directory to remove
 * @param plan the removal's seams: how it is removed, how often, how long a removal must hold, and where a survivor is reported
 * @param plan.remove the removal of one attempt
 * @param plan.attempts how many times the whole removal is run
 * @param plan.pauseMs the pause between two runs
 * @param plan.settleMs how long the directory must stay gone
 * @param plan.report where the account of a survivor goes
 */
export function removeUntilSettled(directory: string, {
  remove = removeTree,
  attempts = ATTEMPTS,
  pauseMs = PAUSE_MS,
  settleMs = SETTLE_MS,
  report = (line: string) => console.error(line),
}: RemovalPlan = {}): void {
  const refusals: string[] = [];
  if (isRemovedInRounds(directory, { remove, attempts, pauseMs, settleMs, refusals })) return;
  if (existsSync(directory)) report(`git-sandbox: ${describeSurvivor(directory)} (pid ${process.pid}, ${attempts} removals ${pauseMs}ms apart, last refusal: ${refusals.at(-1) ?? "none"})`);
}

function isRemovedInRounds(directory: string, { remove, attempts, pauseMs, settleMs, refusals }: RemovalRounds): boolean {
  for (let round = 1; round <= attempts; round++) {
    if (round > 1) pause(pauseMs);
    if (isRemovedAndSettled(directory, { remove, settleMs, refusals })) return true;
  }
  return false;
}

/** Removes `directory` once with `remove`, noting in `refusals` the code of a transient refusal, and says whether it then stays gone for `settleMs`. */
function isRemovedAndSettled(directory: string, { remove, settleMs, refusals }: RemovalStep): boolean {
  const refusal = transientRefusal(remove, directory);
  if (refusal !== undefined) refusals.push(refusal);
  return isGoneAfterSettle(directory, settleMs);
}

/** The code of the transient error `remove` refused `directory` with, `undefined` when it did not refuse; any other error is thrown. */
function transientRefusal(remove: RemoveDirectory, directory: string): string | undefined {
  const removal = attempt(() => remove(directory));
  if (removal.ok) return undefined;
  const code = (removal.error as NodeJS.ErrnoException).code ?? "";
  if (!TRANSIENT.has(code)) throw removal.error;
  return code;
}

function isGoneAfterSettle(directory: string, settleMs: number): boolean {
  if (existsSync(directory)) return false;
  pause(settleMs);
  return !existsSync(directory);
}

/**
 * What is in a directory that would not go, so the red names its writer's work and not only the directory.
 * @param directory the directory that survived its removal
 */
export function describeSurvivor(directory: string): string {
  try {
    // eslint-disable-next-line unicorn/prefer-simple-sort-comparator -- the order must stay code-unit order, which localeCompare would change
    const names = readdirSync(directory, { recursive: true }).map(String).toSorted((left, right) => (left < right ? -1 : 1));
    return `${directory} holds ${names.length} entr${names.length === 1 ? "y" : "ies"} after its removal: ${names.slice(0, ENTRIES_NAMED).join(", ")}${names.length > ENTRIES_NAMED ? ", ..." : ""}`;
  } catch (error) {
    return `${directory} could not be listed after its removal (${(error as NodeJS.ErrnoException).code ?? String(error)})`;
  }
}
