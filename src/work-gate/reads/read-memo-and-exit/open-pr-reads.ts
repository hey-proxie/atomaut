/** The gate's reads of the open pull request list: narrowed by the tick's scopes when they name it, read whole otherwise, and remembered between ticks. */
import { DEFAULT_RECONCILE_MINUTES, stateEntryPath } from "../../../host/host-config.ts";
import { type Scope } from "../../../events/event-queue.ts";
import { narrowedPrList, readPrList, writePrList } from "../../../pulls/pr-list-memory.ts";
import { readTickScopes } from "../../../ticks/tick-scopes.ts";
import { pullViewArgs } from "../../../ticket-port/conditional-reads.ts";
import { conditionalPrs } from "./conditional-pr-reads.ts";
import { conditionalFor } from "./conditional-reads.ts";
import type { ConditionalReads } from "./conditional-reads.types.ts";
import { defaultRun, isAmbientRun, isGhRun } from "./gh-runs.ts";
import { repoNow } from "./gh-spawn.ts";
import { prFields, readPrsAsListed } from "./open-pr-listing.ts";
import { withPagedFiles } from "./paged-pr-files.ts";

/**
 * Open PRs with everything the draft lane needs: ONE call, and a second only for a list that filled its first page (`OPEN_PRS_FIRST_PAGE`).
 *
 * `null` MEANS REFUSED, NEVER EMPTY -- `queueReport`'s rule (#1286), and for its reason: a refused `gh`
 * exits non-zero with empty stdout, so a reader that returns `[]` for it reports "nothing is queued" and
 * the org acts on it. Every caller below must keep the two apart. A refused SECOND read is `null` too: the first page alone is a list that may
 * be cut, which is the one answer a caller cannot tell from a whole one.
 * @param run how `gh` is run, `defaultRun` by default
 * @param conditional the conditional reader, on for the gate's own `gh` when the flag is on
 * @param options the scopes, the memory file and the clock the read uses, one field each below
 * @param options.home whether the read is of the checkout's own repository
 * @param options.tickScopesPath the file the tick's scopes are read from
 * @param options.memoryPath the open list's memory file, the state directory's own when omitted
 * @param options.nowMs the clock in milliseconds, `Date.now()` by default
 */
export function readPrs(run: (args: string[]) => string = defaultRun, conditional: ConditionalReads | null = isGhRun(run) ? conditionalFor(undefined) : null, { home = isAmbientRun(run), tickScopesPath = process.env[TICK_SCOPES_ENV], memoryPath, nowMs = Date.now() }: { home?: boolean; tickScopesPath?: string; memoryPath?: string; nowMs?: number; } = {}): any[] | null {
  const scopes = home && tickScopesPath !== undefined ? readTickScopes(tickScopesPath) : null;
  return readPrsWithScopes({ run, conditional, scopes, memoryPath, nowMs });
}

/** What `readPrs` hands the scopes-aware read: how `gh` is run, the conditional reader, the tick's scopes, the memory file's path and the clock. */
type ScopesReadPr = Readonly<{ run: (args: string[]) => string; conditional: ConditionalReads | null; scopes: Scope[] | null; memoryPath: string | undefined; nowMs: number; }>;

/**
 * THE READ WITH THE TICK'S SCOPES IN HAND: the whole list when the host declaration names no readable scopes, else the narrowed list when the declaration's
 * scopes narrow it, and the whole list read, said and remembered when they do not.
 *
 * `memoryFile` is resolved here and not as a default: poll mode never asks the host declaration for a path, so one it cannot read changes nothing there.
 * A repository with NO open pull requests is never remembered (below), so its list reads whole every tick and its old entry ages for as long as it stays empty: the line would
 * repeat each tick about a state that is not a fault (2026-10-13: one repository was empty for 2 h 20 min, 60 ticks). Said only when there was something to patch, or a list that was not empty.
 * An EMPTY list is never remembered: the first-wave rehearsal answers every call `[]`, and a remembered `[]` would be served as the repository's list (every pull request but the named ones
 * gone). A repository with no open pull requests reads whole each tick, which is one cheap call.
 * @param pr how `gh` is run, the conditional reader, the tick's scopes, the memory file's path and the clock
 */
function readPrsWithScopes(pr: ScopesReadPr): any[] | null {
  if (pr.scopes === null) return readPrsWhole(pr.run, pr.conditional);
  const memoryFile = pr.memoryPath ?? stateEntryPath(OPEN_PRS_MEMORY);
  const repo = repoNow();
  const narrowed = narrowedOpenPrs({ pr, scopes: pr.scopes, memoryFile, repo });
  if (narrowed.mode === "narrowed") {
    rememberOpenPrs({ memoryPath: memoryFile, repo, prs: narrowed.prs, readAtMs: narrowed.readAtMs });
    return withPagedFiles(narrowed.prs, { run: pr.run });
  }
  return readWholeNoted({ pr, memoryFile, repo, narrowed });
}

function narrowedOpenPrs({ pr, scopes, memoryFile, repo }: { pr: ScopesReadPr; scopes: Scope[]; memoryFile: string; repo: string; }) {
  const memory = readPrList({ path: memoryFile, repo, nowMs: pr.nowMs, maxAgeMs: MAX_UNCHANGED_SECONDS * 1000 });
  return narrowedPrList({ repo, memory, scopes, view: (number) => JSON.parse(pr.run(pullViewArgs(number, `${prFields()},state`))) });
}

function readWholeNoted({ pr, memoryFile, repo, narrowed }: { pr: ScopesReadPr; memoryFile: string; repo: string; narrowed: { reason: string; detail: string; }; }): any[] | null {
  const whole = readPrsWhole(pr.run, pr.conditional);
  if (whole === null || whole.length > 0) process.stderr.write(`work-gate: the open list is read whole (${narrowed.reason}: ${narrowed.detail})\n`);
  if (whole !== null && whole.length > 0) rememberOpenPrs({ memoryPath: memoryFile, repo, prs: whole, readAtMs: pr.nowMs });
  return whole;
}

/**
 * The open list read whole: through the conditional reader when it is on, and as `readPrsAsListed` asks it when it is not or it fell back. `null` when refused.
 * @param run how `gh` is run
 * @param conditional the conditional reader, or `null` when the flag is off
 */
function readPrsWhole(run: (args: string[]) => string, conditional: ConditionalReads | null): any[] | null {
  const answered = conditional === null ? undefined : conditionalPrs({ run, conditional });
  return answered === undefined ? readPrsAsListed(run) : answered;
}

/** Where the whole open list is remembered per repository, so a webhook tick re-reads only the pull requests its scopes name (`pr-list-memory.ts`). */
const OPEN_PRS_MEMORY = "open-prs-memory.json";

/** The variable `work-tick.ts` names the tick's scopes in (`TICK_SCOPES_ENV`): this file reads it without importing the tick. */
export const TICK_SCOPES_ENV = "A11Y_TICK_SCOPES_FILE";

/** A remembered list older than this is read whole again: the reconcile that catches what no event named. */
export const MAX_UNCHANGED_SECONDS = DEFAULT_RECONCILE_MINUTES * 60;

/**
 * A list that cannot be remembered is said, and the tick still has its list: the next webhook tick then reads whole, which is the safe answer.
 * @param options the memory file, the repository, the list and the time it was read, one field each below
 * @param options.memoryPath the memory file the list is remembered in
 * @param options.repo the repository the list is of
 * @param options.prs the open pull requests to remember
 * @param options.readAtMs the clock in milliseconds at which the list was read
 */
function rememberOpenPrs({ memoryPath, repo, prs, readAtMs }: { memoryPath: string; repo: string; prs: any[]; readAtMs: number; }): void {
  try {
    writePrList({ path: memoryPath, repo, prs, readAtMs });
  } catch (error) {
    process.stderr.write(`work-gate: the open list could not be remembered (${String((error as Error).message).split("\n")[0]}); the next webhook tick reads whole\n`);
  }
}
