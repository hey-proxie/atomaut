/**
 * The fixtures of the pull request feedback tests: the pull requests the snapshots hold, the check runs, reviews and files they carry, and the reads of the feedback over them.
 */
import { corePolicy } from "../../../src/plugins/policy.ts";
import { readPullFeedback as read } from "./pull-feedback.ts";
import { snapshotsHolding, snapshotsOf } from "./pull-snapshot-fixture.ts";
import type { AuthorSpec, AutoMergeSpec, LinkedRunSpec, NamedRunSpec, PagesSpec, PaginationSpec, RequiredSpec, ReviewSpec, RunSpec, WrapperAsk } from "./pull-feedback.types.ts";

/**
 * The read, with core's own policy for which checks are red: what the plugin is given in a host.
 * @param url the address of the pull request
 * @param self the workers' own login, whose comments and reviews are not feedback
 * @param options the snapshots the read is answered from, and the other logins whose reviews approve nothing at the head, each named below
 * @param options.snapshots the snapshots the read is answered from, which hold the pull request
 * @param options.alsoIgnore the other logins whose reviews approve nothing at the head
 */
export const readPullFeedback = (url: string, self: string, { snapshots, alsoIgnore = [] }: WrapperAsk) => read(url, self, { snapshots, policy: corePolicy(), alsoIgnore });

export const URL = "https://github.com/netboxlabs/nbl-ui-netbox/pull/806";
export const at = (minute: number) => `2026-10-16T12:${String(minute).padStart(2, "0")}:00Z`;
export const ms = (minute: number) => Date.parse(at(minute));

export const pullWith = ({ state = "OPEN", reviews = [] as unknown[], comments = [] as unknown[], threads = [] as unknown[], checks = [] as unknown[], mergeable = "MERGEABLE",
  mergeStateStatus = "CLEAN", base = "main", files = [] as string[], head = undefined as string | undefined,
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- pull-feedback.test.ts passes null (no review required) and undefined (not said), which reviewDecisionOf tells apart
  reviewDecision = undefined as string | null | undefined, body = undefined as string | undefined, autoMergeRequest = undefined as AutoMergeSpec } = {}) => ({
  state, headRefOid: head, reviewDecision, body, autoMergeRequest, mergeable, mergeStateStatus, baseRefName: base, files: { nodes: files.map((path) => ({ path })), pageInfo: { hasNextPage: false, endCursor: null } },
  reviews: { nodes: reviews }, comments: { nodes: comments }, reviewThreads: { nodes: threads.map((c) => ({ comments: { nodes: [c] } })) },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] },
});

/** The pull request fields a test lays on its pull request: the ones `pullWith` takes. */
export type PullFields = Parameters<typeof pullWith>[0];

/**
 * The feedback read of a pull request that is given whole, asked by `self`, with `alsoIgnore` left out too.
 * @param pull the pull request, as the snapshots hold it
 * @param self the workers' own login
 * @param alsoIgnore the other logins whose feedback is left out
 */
export const feedbackOfPull = (pull: Record<string, unknown>, self = "me", alsoIgnore: string[] = []) => readPullFeedback(URL, self, { snapshots: answering(pull).run, alsoIgnore });

/**
 * The feedback read of a pull request with `fields` laid on it, asked by `self`.
 * @param fields the pull request's fields that replace the defaults
 * @param self the workers' own login
 * @param alsoIgnore the other logins whose feedback is left out
 */
export const feedbackWith = (fields: PullFields, self = "me", alsoIgnore: string[] = []) => feedbackOfPull(pullWith(fields), self, alsoIgnore);

/**
 * Snapshots that hold `pull` as the pull request (`null`: the repository has none), as `run`, which the read is handed.
 * @param pull the pull request's fields, or null when the repository has none
 */
export function answering(pull: Record<string, unknown> | null) {
  return { run: pull === null ? snapshotsOf({ "netboxlabs/nbl-ui-netbox": [] }) : snapshotsHolding(pull) };
}


/**
 * A check run of the tests, completed at `spec.minute`, under `name`, with its conclusion.
 * @param name the check's name
 * @param conclusion what the run concluded, or null while it runs
 * @param spec the check run's minute and whether the base requires it
 * @param spec.minute the minute it completed
 * @param spec.isRequired whether the base requires it
 */
export const checkRunAt = (name: string, conclusion: string | null, { minute, isRequired = false }: RunSpec) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), isRequired });

/**
 * A check run of the tests that has started, and has completed when it has a conclusion.
 * @param name the check's name
 * @param conclusion what the run concluded, or null while it runs
 * @param spec the check run's minute and whether the base requires it
 * @param spec.minute the minute it was seen at
 * @param spec.isRequired whether the base requires it
 */
export const pendingRun = (name: string, conclusion: string | null, { minute, isRequired = false }: RunSpec) => ({ __typename: "CheckRun", name, conclusion, startedAt: at(minute), completedAt: conclusion === null ? null : at(minute), isRequired });

/**
 * A check run of the tests whose job page is named.
 * @param name the check's name
 * @param conclusion what the run concluded
 * @param spec the check run's minute and job page
 * @param spec.minute the minute it completed
 * @param spec.detailsUrl the address of its job's page, or null
 */
export const linkedRun = (name: string, conclusion: string, { minute, detailsUrl }: LinkedRunSpec) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), detailsUrl, isRequired: false });

/**
 * A failed check run of the tests, completed at `minute`, that the base requires or does not.
 * @param name the check's name
 * @param minute the minute it completed
 * @param spec whether the base requires it
 * @param spec.isRequired whether the base requires it
 */
export const failedJobRun = (name: string, minute: number, { isRequired }: RequiredSpec) => ({ __typename: "CheckRun", name, conclusion: "FAILURE", completedAt: at(minute), detailsUrl: `https://github.com/x/y/actions/runs/${minute}/job/${minute + 1}`, isRequired });

/**
 * A review of the tests in `state`, submitted at `minute`, on the commit `oid`, by `login`.
 * @param state the review's state
 * @param minute the minute it was submitted
 * @param spec the commit it is on, and its author's login
 * @param spec.oid the commit it is on
 * @param spec.login the author's login
 */
export const review = (state: string, minute: number, { oid, login = "a11ign-reviewer" }: ReviewSpec) => ({ state, submittedAt: at(minute), author: { login }, commit: { oid } });

/** The address of job `job` of announcement run `run`, as the gate checks name it. */
export const RUN_URL = (run: number, job: number) => `https://github.com/a11ign/announcement-emulator/actions/runs/${run}/job/${job}`;

/**
 * A gate check run of the tests on the announcement run, completed at `minute`.
 * @param conclusion what the run concluded, or null while it runs
 * @param run the run's number
 * @param spec the check run's minute, whether the base requires it, and its name
 * @param spec.minute the minute it completed
 * @param spec.isRequired whether the base requires it
 * @param spec.name the check's name
 */
export const gateRun = (conclusion: string | null, run: number, { minute, isRequired = true, name = "gate" }: NamedRunSpec) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), detailsUrl: RUN_URL(run, run + 1), isRequired });

/** The address of job `id` of run `id` of the tests' repository, as the failing checks name it. */
export const jobPage = (id: number) => `https://github.com/netboxlabs/nbl-ui-netbox/actions/runs/${id}/job/${id + 1}`;

/** The address of job `job` of run `run` of the tests' repository. */
export const jobUrl = (run: number, job: number) => `https://github.com/netboxlabs/nbl-ui-netbox/actions/runs/${run}/job/${job}`;

/**
 * The address of a job and an in-progress check run there.
 * @param name the check's name
 * @param run the run's number
 * @param job the job's number
 */
export const inProgress = (name: string, run: number, job: number) => ({ __typename: "CheckRun", name, status: "IN_PROGRESS", conclusion: null, startedAt: at(1), detailsUrl: jobUrl(run, job) });

/**
 * A check of a test that concluded in a run, as the run and job numbers give it.
 * @param name the check's name
 * @param conclusion what the run concluded
 * @param ids the run's number, then the job's
 */
export const jobCheck = (name: string, conclusion: string, ids: number[]) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(ids[1]), isRequired: false, detailsUrl: jobUrl(ids[0], ids[1]) });

/**
 * A check of the tests, named `name`, completed at `minute`, with its conclusion and whether the base requires it.
 * @param name the check's name
 * @param conclusion what the run concluded, or null while it runs
 * @param spec the minute it completed and whether the base requires it
 * @param spec.minute the minute it completed
 * @param spec.isRequired whether the base requires it
 */
export const check = (name: string, conclusion: string | null, { minute, isRequired = false }: RunSpec) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), isRequired });

/**
 * The review of the head `h2` in `state`, submitted at minute 30 by `author`.
 * @param state the review's state
 * @param author the author, as GraphQL answers
 */
export const reviewAtHead = (state: string, author: AuthorSpec) => ({ state, submittedAt: at(30), author, commit: { oid: "h2" } });

/**
 * A pages-shaped files answer: one node per path, and whether more pages follow, and where the next starts.
 * @param paths the paths on the page
 * @param pagination whether more pages follow, and where the next starts
 * @param pagination.hasNextPage whether more pages follow
 * @param pagination.endCursor the cursor the next page starts at, or null for none
 */
export const page = (paths: string[], { hasNextPage, endCursor }: PaginationSpec) => ({ nodes: paths.map((path) => ({ path })), pageInfo: { hasNextPage, endCursor } });

/**
 * Snapshots holding the pull request's first files page, and the second page's answer -- or its failure.
 * @param pages the two pages the snapshots hold answers for
 */
export const paged = (pages: PagesSpec) => snapshotsHolding({ ...pullWith(), files: pages.first }, { files: pages.second === undefined ? {} : { c1: pages.second } });

/**
 * The feedback of a pull request whose first page of files is `files`, with the merge state left alone.
 * @param files the pull request's files, as the query answers them
 */
export const feedbackOfFiles = (files: unknown) => readPullFeedback(URL, "me", { snapshots: snapshotsHolding({ ...pullWith(), files }) });

/**
 * The verdict at the head `h2` of the reviews given, read by the worker's account and with the reviewer's approvals left out.
 * @param reviews the reviews of the pull request
 */
export const verdictFeedback = (reviews: unknown[]) => feedbackWith({ head: "h2", reviews }, "worker-bot", ["a11ign-reviewer"]);

/**
 * The reviewed decision a pull request answers, through the feedback.
 * @param reviewDecision the review decision the query answers
 */
export const reviewDecisionOf = async (reviewDecision: string | null) => {
  const feedback = await feedbackWith({ reviewDecision });
  return feedback?.reviewDecision;
};

/**
 * Whether the pull request is behind its base, as the feedback reads its merge state.
 * @param mergeStateStatus the merge state the query answers
 */
export const behindOf = async (mergeStateStatus: string) => {
  const feedback = await feedbackWith({ mergeStateStatus });
  return feedback?.behind;
};

/**
 * Whether the pull request is blocked, as the feedback reads its merge state.
 * @param mergeStateStatus the merge state the query answers
 */
export const blockedOf = async (mergeStateStatus: string) => {
  const feedback = await feedbackWith({ mergeStateStatus });
  return feedback?.blocked;
};

/**
 * The mergeable state the feedback reads of a pull request.
 * @param mergeable the mergeable state the query answers
 */
export const mergeableOf = async (mergeable: string) => {
  const feedback = await feedbackWith({ mergeable }, "worker-bot");
  return feedback?.mergeable;
};

/**
 * Whether the feedback says the head is approved, read by the workers' account.
 * @param fields the pull request's fields, its reviews among them
 */
export const approvedAt = async (fields: PullFields) => {
  const feedback = await feedbackWith(fields, "worker-bot");
  return feedback?.approvedAtHead;
};

/**
 * The checks the feedback says are pending on a pull request with `checks`.
 * @param checks the check runs and statuses the head's rollup holds
 */
export const pendingOf = async (checks: unknown[]) => {
  const feedback = await feedbackWith({ checks });
  return feedback?.pendingRequired;
};

/**
 * The checks the feedback says were cancelled and required on a blocked pull request with `checks`.
 * @param checks the check runs and statuses the head's rollup holds
 */
export const cancelledRequiredOf = async (checks: unknown[]) => {
  const feedback = await feedbackWith({ mergeStateStatus: "BLOCKED", checks });
  return feedback?.cancelledRequired;
};

/**
 * The body the feedback reads of a pull request, once `body` is laid on it.
 * @param body the pull request's body, as the query answers it
 */
export const bodyOf = async (body: string | undefined) => {
  const feedback = await feedbackWith({ body });
  return feedback?.body;
};

/**
 * The feedback of a pull request whose last edit is `lastEditedAt`.
 * @param lastEditedAt the time the body was last edited, or null for never
 */
export const lastEditedFeedback = (lastEditedAt: string | null) => feedbackOfPull({ ...pullWith(), lastEditedAt });

/**
 * The feedback of a pull request as the snapshots hold it, from a fork or not.
 * @param pull the pull request as the snapshots hold it
 */
export const forkFeedback = (pull: Record<string, unknown>) => feedbackOfPull(pull);

/**
 * The auto-merge state the feedback reads of a pull request, read by the workers' account.
 * @param autoMergeRequest the auto-merge request the query answers, or null when it is off
 */
export const armedFeedback = (autoMergeRequest: AutoMergeSpec) => feedbackWith({ autoMergeRequest }, "worker-bot");
