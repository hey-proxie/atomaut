// @ts-check
/** Never use a top-level `await` here: main imports work-gate.ts, which imports this module, and a module awaiting its own importer never settles. */

import { FAILURE_LEDGER_FILE } from "../failures/failure-ledger.ts";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { keyedCommentsOf } from "../ticket-port/approved-unqueued-reads.ts";
import type { PostApprovedUnqueuedInput, PostReadingInput, PostResult, ReadingInput } from "./approved-unqueued.types.ts";
import { isBudgetRefusedIn, MARKER, parseKey, READING_ROW, renderReading, writeRowComment } from "./approved-unqueued-program/day-comment.ts";
import { countsOfRow, dayBefore, PERSIST_DAYS, recordIncidents, utcDay } from "./approved-unqueued-program/persistence.ts";
import { openPullsAcross, readReading } from "./approved-unqueued-program/reading.ts";

/** How long an approved pull request may stand unarmed before it is listed. THE ROW'S FIGURE, the one `org-health.ts`'s `approved-unqueued` canary signal already counts by; a pull request at exactly this age is not listed. */
export {UNQUEUED_MINUTES} from "../org-health/org-health.ts";
export type { MergedPr, OpenPr, ReviewRead } from "./approved-unqueued.types.ts";

/** Runs the manual reading; a failure is said on stderr and sets the exit code, so the entry point never rejects. */
export async function runAsEntry(): Promise<void> {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`approved-unqueued: ${Error.isError(error) ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

/**
 * The manual run, `node src/pulls/approved-unqueued.ts [--refresh] [--dry-run]`: it reads the open list itself and goes through the gate's own runner, `defaultRun`, for the host's cache and the pool's accounting.
 */
async function main(): Promise<void> {
  refuseUnknownFlags(["--refresh", "--dry-run", "--repo="], { entry: new URL("approved-unqueued.ts", import.meta.url).href, command: "node src/pulls/approved-unqueued.ts" });
  const { homeProjectDeclaration, stateEntryPath, defaultRun } = await loadRunDependencies();
  const declaration = homeProjectDeclaration();
  const repos = [...new Set(declaration.tracker.map((tracker) => tracker.repo))];
  const now = Date.now();
  const prs = openPullsAcross(repos, defaultRun);
  if (process.argv.includes("--dry-run")) return printDryRun({ prs, repos, now, run: defaultRun });
  const repository = flagValue(process.argv, "repo") ?? declaration.repo;
  const result = postApprovedUnqueued({ prs, repos, repo: repository, now, run: defaultRun, logPath: stateEntryPath(FAILURE_LEDGER_FILE), refresh: process.argv.includes("--refresh") });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

/**
 * THE DAY'S POST. `prs` is the tick's own list across the declared repositories (`null` is a refused read: nothing is posted, never a 0). With the day's comment already on the row
 * and `refresh` false it reads nothing more and files only what the comments themselves say; with `refresh` it reads, and EDITS the comment when its text changed.
 * A day's comment whose text carries a budget refusal is NOT "already posted" (#1674): the tick that has budget reads it again and edits it. A day whose text still carries
 * one when the NEXT day's tick runs has ended with it, so its key is stamped `unread` and it ends a streak as any day that cannot be cited does.
 * A failed ledger write or comment is thrown to the caller, which says so: a post that could not tell whether the day's comment is there must not guess.
 * It is read-only except for its one comment, and that comment is the state: a streak is read from the previous days' first lines, so nothing local can disagree with the row.
 * @param input the tick's list and the reading's settings
 * @param input.prs the open pull requests across the repositories, `null` for a refused read
 * @param input.repos the repositories the reading covers
 * @param input.repo the home repository, where the row is
 * @param input.now the current time in milliseconds
 * @param input.run the seam that runs one gh command
 * @param input.logPath the failure ledger file the incidents are written to
 * @param input.refresh whether to re-read and edit a day already posted
 */
export function postApprovedUnqueued({ prs, repos, repo, now, run, logPath, refresh = false }: PostApprovedUnqueuedInput): PostResult {
  const day = utcDay(now);
  const keyed = keyedCommentsOf({ repo, row: READING_ROW, marker: MARKER, since: `${dayBefore(day, PERSIST_DAYS)}T00:00:00Z`, run });
  const counts = countsOfRow({ keyed, day, repo, run });
  const today = keyed.find(({ body }) => parseKey(body)?.day === day);
  if (today !== undefined && !refresh && !isBudgetRefusedIn(today.body)) return { posted: false, why: "already-posted", day, incidents: recordIncidents({ logPath, day, counts, repo, now }) };
  if (prs === null) return { posted: false, why: "unread", day, incidents: 0, detail: "the open pull-request list was refused" };
  return postReading({ reading: readReading({ prs, repos, now, run }), today, counts, repo, run, logPath, now });
}

function postReading({ reading, today, counts, repo, run, logPath, now }: PostReadingInput): PostResult {
  const text = renderReading(reading);
  counts.set(reading.day, parseKey(text)?.count ?? null);
  const incidents = recordIncidents({ logPath, day: reading.day, counts, repo, now });
  return writeRowComment({ reading, text, today, incidents, repo, run });
}

async function loadRunDependencies() {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { defaultGhRun: defaultRun } = await import("../work-gate/reads/read-memo-and-exit/gh-runs.ts");
  return { homeProjectDeclaration, stateEntryPath, defaultRun };
}

function printDryRun({ prs, repos, now, run }: ReadingInput): void {
  process.stdout.write(`${renderReading(readReading({ prs, repos, now, run }))}\n`);
}
