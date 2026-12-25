// @ts-check
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { EXCERPT_CHARS, FULL_EXCERPT_CHARS, jobFailuresOf } from "../check-failures/read-failures.ts";
import type { CheckFailure } from "../check-failures/read-failures.types.ts";
import { withoutRollUp } from "./queue-jobs.ts";

/** The merge queue's run behind a removal: its address, the names of the jobs that failed, the head it built (null when the host cannot say), and with `failures` why each job failed. */
export type QueueRun = Readonly<{ runUrl: string; jobs: readonly string[]; builtHead: string | null; failures?: readonly CheckFailure[] }>;

/**
 * The `queueRun` field of a record's answer (HEY-396), asked with `queue=1`: for an open pull request the queue last removed for a failed check, the run it was removed by, or null when that run could not be read, never an empty list.
 * Nothing when not asked, or when there is no such removal.
 * @param codeHost the host the run and its logs are read through
 * @param record the pull request read
 * @param query the request's query string, with `queue=1` and, for the excerpts, `failures`
 */
export async function queueRunAsked(codeHost: CodeHost, record: PullRecord, query: URLSearchParams): Promise<Readonly<{ queueRun?: QueueRun | null }>> {
  if (query.get("queue") !== "1" || record.state !== "open" || record.queueRemoval?.reason !== "failed_checks") return {};
  return { queueRun: await queueRunOf(codeHost, record.url, { groupCommit: record.queueRemoval.groupCommit, asked: query.get("failures") }) };
}

/** The run of the merge group at `groupCommit` that removed the pull request at `url`, read through `codeHost`, or null when it cannot be read; `asked` is the request's `failures`. */
async function queueRunOf(codeHost: CodeHost, url: string, { groupCommit, asked }: Readonly<{ groupCommit: string | null; asked: string | null }>): Promise<QueueRun | null> {
  if (groupCommit === null || codeHost.readQueueFailure === undefined) return null;
  const read = await codeHost.readQueueFailure(url, groupCommit).catch(() => null);
  if (read === null) return null;
  const jobs = withoutRollUp(read.jobs, ({ name }) => name);
  const failures = asked === null ? {} : { failures: await jobFailuresOf(codeHost, jobs, asked === "all" ? FULL_EXCERPT_CHARS : EXCERPT_CHARS) };
  const builtHead = (await codeHost.readQueuedHead?.(url, groupCommit).catch(() => null)) ?? null;
  return { runUrl: read.runUrl, jobs: jobs.map(({ name }) => name), builtHead, ...failures };
}
