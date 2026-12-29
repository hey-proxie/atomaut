// @ts-check
import { errorLinesOfLog } from "../../ci/ci-log-lines.ts";
import type { DependencyPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { redGroupKey } from "./classify.ts";
import { isDue, releaseOf } from "./context.ts";
import type { SweepContext } from "./context.types.ts";
import type { FailedCheck, GroupPull, RedGroup, RerunOfHead } from "./red-group.types.ts";
import type { AskForTicket } from "./request.types.ts";
import { MAX_JOBS, redGroupRequest } from "./ticket-request.ts";
import type { FailingJob } from "./ticket-request.types.ts";

/**
 * A group pull request: green clears its record, red for the first time at a head is rerun once, and red again at that head is asked for (`ask`). A read that fails, or a head with a required check still pending, changes
 * nothing: "red" is a failing check with nothing required pending, so a rerun in progress is not a second red. The read takes no review comments, since a dependency group is judged by its checks and the read never reaches a card.
 *
 * @param context the sweep the group belongs to, with its dependencies and its state
 * @param ask the callback that asks for a ticket for a request
 * @param target the group pull request to read
 * @param target.repository the repository the pull request is in
 * @param target.pull the pull request
 * @param target.group the dependency group's name
 * @param target.self the account the board acts as, whose feedback is not read
 */
export async function watchGroup(context: SweepContext, ask: AskForTicket, { repository, pull, group, self }: GroupPull): Promise<void> {
  const read = await readGroupFeedback(context, pull, self);
  if (read === null) return;
  const recorded = `${repository}#${pull.number}`;
  const isPending = (read.pendingRequired ?? []).length > 0;
  if (read.failing.length === 0) {
    if (!isPending) forgetRerunOf(context, recorded);
    return;
  }
  if (isPending) return;
  await actOnRedGroup(context, ask, { repository, pull, group, recorded, head: read.head ?? pull.headSha, failures: read.failures });
}

async function readGroupFeedback(context: SweepContext, pull: DependencyPull, self: string) {
  const read = await context.deps.codeHost.readPullFeedback(pull.url, self);
  const key = `dependency-checks ${pull.url}`;
  if (read === null) context.deps.reads.missed({ key, service: "github", words: `dependency updates: ${pull.url}'s checks could not be read, so the next sweep asks again`, undone: "dependency pull requests are not looked at" });
  else context.deps.reads.answered(key);
  return read;
}

function forgetRerunOf(context: SweepContext, recorded: string): void {
  if (context.state.reruns[recorded] !== undefined) context.forgetReruns([recorded]);
}

async function actOnRedGroup(context: SweepContext, ask: AskForTicket, { repository, pull, group, recorded, head, failures }: RedGroup): Promise<void> {
  const { deps, state } = context;
  const key = redGroupKey(repository, pull.number, head);
  if (!isDue(state.tickets[key], deps.now(), releaseOf(deps))) return;
  if (state.reruns[recorded] !== head) return rerunOnce(context, { recorded, head, url: pull.url, failures });
  await ask({ key, repository, request: async (team, epic) => redGroupRequest({ team, epic, repository, url: pull.url, headRefName: pull.headRefName, group, head, jobs: await failingJobsOf(context, failures) }) });
}

/**
 * Each failing check, and for the first few the lines of its log that name the failure; a log that cannot be read leaves the job named with no lines.
 *
 * @param context the sweep the failures belong to
 * @param context.deps the dependencies, including the code host that reads the logs
 * @param failures the failing checks of the head, each with the address of its details
 */
async function failingJobsOf({ deps }: SweepContext, failures: readonly FailedCheck[]): Promise<FailingJob[]> {
  const jobs: FailingJob[] = [];
  for (const [at, { name, detailsUrl }] of failures.entries()) {
    const text = detailsUrl !== null && at < MAX_JOBS ? await deps.codeHost.readCheckLog(detailsUrl) : null;
    jobs.push({ name, detailsUrl, lines: text === null ? [] : errorLinesOfLog(text) });
  }
  return jobs;
}

/**
 * Rerun the failed checks of a head and record the head. A rerun the host refuses is no reason to wait for ever: the head is recorded as rerun, so the next sweep asks for the ticket, and the refusal is said.
 *
 * @param context the sweep the rerun belongs to
 * @param context.deps the dependencies, including the code host that reruns the checks
 * @param context.recordRerun records a head as rerun
 * @param rerun the head whose failed checks are rerun
 * @param rerun.recorded the key the head is recorded under
 * @param rerun.head the commit whose checks are rerun
 * @param rerun.url the group pull request's address, for the log
 * @param rerun.failures the failing checks, each with the address of its details
 */
async function rerunOnce({ deps, recordRerun }: SweepContext, { recorded, head, url, failures }: RerunOfHead): Promise<void> {
  const jobs = failures.flatMap(({ detailsUrl }) => (detailsUrl === null ? [] : [detailsUrl]));
  const refused = jobs.length === 0 ? "no failed check names a job to rerun" : await deps.codeHost.rerunFailedChecks(jobs);
  if (refused !== null) deps.log(`dependency updates: the failed checks of ${url} could not be rerun (${refused}), so a second red is read as the first`);
  recordRerun(recorded, head);
}
