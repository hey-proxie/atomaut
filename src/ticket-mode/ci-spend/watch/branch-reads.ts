// @ts-check
/** Reads the workflow runs of a ticket's branch in each of its repositories, and records what changed. */
import type { BranchCiRun } from "../../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { DEFAULT_CADENCE_MS } from "../../repeated-reads/repeated-reads.ts";
import { mergedRuns, recordClosedRead, recordRuns, settledAttempts } from "../store.ts";
import type { TicketCi } from "../store.types.ts";
import type { ReadBranchCi, ReadOfRepositories, RepositoryRead, RunsRead } from "./branch-reads.types.ts";
import { FINISHED_READ_MS, isReadForClosing, lastRead, lastTried, noteTime } from "./read-schedule.ts";
import { fullNameOf } from "./repository-facts.ts";
import { sayOnce } from "./said-once.ts";

/**
 * Read the workflow runs of the branch of `entry`'s ticket in each repository its run works in, with `readBranchCi`, and record on `context`'s queue what changed, or that the history was read in full for the first time (of a branch that has run nothing
 * too: the runs it gains later are new). A repository that cannot be named, or that the code host cannot be asked about, is said once, leaves what is held as it is, and leaves the history unread.
 * Only a read that every repository answered keeps a finished run's CI from being asked again for a while, so a failed one is tried by the next sweep.
 * @param context the pool whose queue records the runs
 * @param entry the run on the board
 * @param readBranchCi the code host's read of a branch's workflow runs
 */
export async function readTicket(context: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<void> {
  const { store, now } = context;
  const key = entry.ticket.key;
  const began = now();
  const isClosingRead = isReadForClosing(context, entry);
  noteTime({ times: lastTried, context, key, now: began });
  const { read, readInFull } = await readAllRepos(context, entry, readBranchCi);
  const record = store.get().ciSpend?.[key];
  const firstFull = readInFull && record?.historyReadAt === undefined;
  if (firstFull || isSayingMore(record, read)) update(context, (queue) => recordRuns(queue, key, { read, now: now(), fullSince: readInFull ? began : undefined }));
  if (readInFull && isClosingRead) update(context, (queue) => recordClosedRead(queue, key, began));
}

async function readAllRepos(context: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<ReadOfRepositories> {
  const read: BranchCiRun[] = [];
  let isReadInFull = true;
  const repos = entry.repos ?? [];
  for (const repository of repos) {
    const runs = await readRepository({ context, entry, repository, readBranchCi });
    if (runs === null) isReadInFull = false;
    else read.push(...runs);
  }
  if (isReadInFull) noteTime({ times: lastRead, context, key: entry.ticket.key, now: context.now() });
  return { read, readInFull: isReadInFull };
}

async function readRepository({ context, entry, repository, readBranchCi }: RepositoryRead): Promise<readonly BranchCiRun[] | null> {
  const { store } = context;
  const key = entry.ticket.key;
  const fullName = await fullNameOf(context, repository);
  if (fullName === null) {
    sayOnce(context, `${key} ${repository} clone`, `${key}: ${repository} names no repository on the code host, so its CI was not read`);
    return null;
  }
  const runs = await readBranchCi(fullName, entry.ticket.branch, settledAttempts(store.get(), key));
  noteRunsRead(context, entry, { fullName, runs });
  return runs;
}

/** Tells the rule of repeated reads (HEY-448) of `context` whether the workflow `runs` of `entry`'s branch in `fullName` were read. */
function noteRunsRead(context: PoolContext, entry: Entry, { fullName, runs }: RunsRead): void {
  const { key, branch } = entry.ticket;
  const read = `ci ${key} ${fullName}`;
  if (runs !== null) return readAnswered(context, read);
  const words = `${key}: the workflow runs on ${branch} in ${fullName} could not be read, so its CI was not counted; the next sweep asks again`;
  readMissed(context, { key: read, service: "github", words, undone: "the CI that pushes cost is not counted", everyMs: isLive(entry) ? DEFAULT_CADENCE_MS : FINISHED_READ_MS });
}

/** Whether the runs `read` say more of a ticket's CI than its `record` holds. PURE. */
function isSayingMore(record: TicketCi | undefined, read: readonly BranchCiRun[]): boolean {
  const held = record?.runs ?? {};
  return JSON.stringify(mergedRuns(held, read, record?.total)) !== JSON.stringify(held);
}
