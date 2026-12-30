// @ts-check
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { EXCERPT_CHARS, FULL_EXCERPT_CHARS, jobFailuresOf } from "../check-failures/read-failures.ts";
import type { QueueRun, QueueRunAnswer, QueueRunAsk } from "./queue-run.types.ts";
import { withoutRollUp } from "./without-roll-up.ts";

/**
 * The `queueRun` field of a record's answer (HEY-396), asked with `queue=1`: for an open pull request the queue last removed for a failed check, the run it was removed by, or null when that run could not be read, never an empty list.
 * Nothing when not asked, or when there is no such removal.
 * @param codeHost the host the run and its logs are read through
 * @param record the pull request read
 * @param query the request's query string, with `queue=1` and, for the excerpts, `failures`
 */
export async function queueRunAsked(codeHost: CodeHost, record: PullRecord, query: URLSearchParams): Promise<QueueRunAnswer> {
  if (query.get("queue") !== "1" || record.state !== "open" || record.queueRemoval?.reason !== "failed_checks") return {};
  return { queueRun: await queueRunOf(codeHost, record.url, { groupCommit: record.queueRemoval.groupCommit, asked: query.get("failures") }) };
}

/** The run of the merge group at `groupCommit` that removed the pull request at `url`, read through `codeHost`, or null when it cannot be read; `asked` is the request's `failures`. */
async function queueRunOf(codeHost: CodeHost, url: string, { groupCommit, asked }: QueueRunAsk): Promise<QueueRun | null> {
  if (groupCommit === null || codeHost.readQueueFailure === undefined) return null;
  const read = await valueOrNull(codeHost.readQueueFailure(url, groupCommit));
  if (read === null) return null;
  const jobs = withoutRollUp(read.jobs, ({ name }) => name);
  const failures = asked === null ? {} : { failures: await jobFailuresOf(codeHost, jobs, asked === "all" ? FULL_EXCERPT_CHARS : EXCERPT_CHARS) };
  const builtHead = await valueOrNull(codeHost.readQueuedHead?.(url, groupCommit));
  return { runUrl: read.runUrl, jobs: jobs.map(({ name }) => name), builtHead, ...failures };
}

/**
 * The awaited value of a read, or null when it fails or is nothing.
 * @param read the read to await
 */
async function valueOrNull<T>(read: Promise<T> | undefined): Promise<T | null> {
  try {
    return (await read) ?? null;
  } catch {
    return null;
  }
}
