/**
 * module: a pull request's feedback with the jobs no runner took taken out of it (HEY-394), before anything else sees it: no round, no red on a card, no whole-run rerun. What is taken out and leaves no other red is pending, never green.
 */
import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { forget, lookAtRun, type LookContext, recordsOf } from "./look.ts";
import { recordKey, type UnacquiredRecord } from "./store.ts";

const JOB_ADDRESS = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/job\/\d+/;

/**
 * The records of the pull request at `url` on `ctx`.
 * @param ctx the board
 * @param url the pull request's address
 */
export const recordsOfPull = (ctx: LookContext, url: string): UnacquiredRecord[] =>
  Object.values(recordsOf(ctx) ?? {}).filter((record) => record.pull !== null && isSamePull(record.pull, url));

const runOf = (detailsUrl: string | null): Readonly<{ repository: string; runId: number }> | null => {
  const match = JOB_ADDRESS.exec(detailsUrl ?? "");
  return match === null ? null : { repository: match[1], runId: Number(match[2]) };
};

const keyOf = (detailsUrl: string | null): string | null => {
  const run = runOf(detailsUrl);
  return run === null ? null : recordKey(run.repository, run.runId);
};

/**
 * `read` of the pull request at `url`, as the board is to act on it.
 * @param ctx the board
 * @param url the pull request's address
 * @param read what the code host said of it
 */
export async function withoutUnacquired(ctx: LookContext, url: string, read: PullFeedback): Promise<PullFeedback> {
  forgetStale(ctx, url, read);
  if (read.state !== "open") return read;
  const hidden = await hiddenByRun(ctx, url, read);
  return [...hidden.values()].every((names) => names.size === 0) ? read : masked(read, hidden);
}

/** Forget the records of `url` on `ctx` that no longer hold by what was read of it (`state`, `head`): it is not open, or its head moved. */
function forgetStale(ctx: LookContext, url: string, { state, head }: PullFeedback): void {
  const isStale = (record: UnacquiredRecord): boolean => state !== "open" || (head !== null && record.head !== head);
  for (const { repository, runId } of recordsOfPull(ctx, url).filter(isStale)) forget(ctx, recordKey(repository, runId));
}
/** The hidden job names of each run of {@link runsOfPull}, from `ctx`, `url` and `read`. */
async function hiddenByRun(ctx: LookContext, url: string, read: PullFeedback): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const hidden = new Map<string, ReadonlySet<string>>();
  for (const [key, { repository, runId, addresses }] of runsOfPull(ctx, url, read)) {
    hidden.set(key, new Set((await lookAtRun(ctx, { repository, runId, pull: url }, [...new Set(addresses)].sort().join(" "))).hidden));
  }
  return hidden;
}

/** A run to look at, with the addresses of the checks of it that were read. */
type SeenRun = Readonly<{ repository: string; runId: number; addresses: readonly string[] }>;

/** The runs behind the red and cancelled checks of `read`, and each run held for `url` on `ctx`, by key. */
function runsOfPull(ctx: LookContext, url: string, read: PullFeedback): ReadonlyMap<string, SeenRun> {
  const runs = new Map<string, SeenRun>(recordsOfPull(ctx, url).map(({ repository, runId }) => [recordKey(repository, runId), { repository, runId, addresses: [] }]));
  for (const { detailsUrl } of [...read.failures, ...(read.cancelled ?? []), ...(read.cancelledRequired ?? [])]) addAddress(runs, detailsUrl);
  return runs;
}

/** Add the check at `detailsUrl` to its run among `runs`, when it names one. */
function addAddress(runs: Map<string, SeenRun>, detailsUrl: string | null): void {
  const run = runOf(detailsUrl);
  if (run === null) return;
  const key = recordKey(run.repository, run.runId);
  runs.set(key, { ...run, addresses: [...(runs.get(key)?.addresses ?? []), detailsUrl!] });
}

/** `read` without the checks `hidden` names, by run: a required one taken out is pending, so it never reads as passed. */
function masked(read: PullFeedback, hidden: ReadonlyMap<string, ReadonlySet<string>>): PullFeedback {
  const isHidden = ({ name, detailsUrl }: FailingCheck): boolean => hidden.get(keyOf(detailsUrl) ?? "")?.has(name) === true;
  const shown = (checks: readonly FailingCheck[]): FailingCheck[] => checks.filter((check) => !isHidden(check));
  const failures = shown(read.failures);
  const failing = stillFailing(read, failures, isHidden);
  return {
    ...read, failures, failing, ...(failing.length === 0 ? { failedAt: null } : {}),
    ...(read.cancelled === undefined ? {} : { cancelled: shown(read.cancelled) }),
    ...(read.cancelledRequired === undefined ? {} : { cancelledRequired: shown(read.cancelledRequired) }),
    ...pendingOf(read, isHidden),
  };
}

/** The failing names of `read` but those whose every failure `isHidden` took from `failures`. */
function stillFailing(read: PullFeedback, failures: readonly FailingCheck[], isHidden: (check: FailingCheck) => boolean): readonly string[] {
  const gone = new Set(read.failures.filter(isHidden).map(({ name }) => name));
  return read.failing.filter((name) => !gone.has(name) || failures.some((check) => check.name === name));
}

/** The required checks of `read` that are pending once the hidden ones are: those `isHidden` names among the failing and the cancelled. */
function pendingOf(read: PullFeedback, isHidden: (check: FailingCheck) => boolean): Pick<PullFeedback, "pendingRequired"> {
  const failed = read.failures.filter((check) => isHidden(check) && read.failing.includes(check.name));
  const held = [...failed, ...(read.cancelledRequired ?? []).filter(isHidden)].map(({ name }) => name);
  return held.length === 0 ? {} : { pendingRequired: [...new Set([...(read.pendingRequired ?? []), ...held])] };
}
