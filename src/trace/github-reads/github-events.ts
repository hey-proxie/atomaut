import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import { presentFields } from "../../lib/received.ts";
import { everyItemShaped, isShaped } from "../../lib/shaped.ts";
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import type { TraceEvent } from "../store.ts";
import type { CheckRun, CheckRunsInput, CheckRunsReply, CountedGh, DraftInput, Gh, GithubEventsInput, GithubKind, IssueReply, MadeRecord, MergeContext, PageItems, RecordInput, SubjectRead, TimelineEvent, TimelineInput } from "./github-events.types.ts";

const PAGE = 100;
const MAX_PAGES = 30;
const MERGE_REMOVAL_WINDOW_MS = 5000;

/**
 * The labels that say a row or pull request is WAITING, or on whom: an order to a session (the project's answer prefix, from its vocabulary) and a hold. The claim's own
 * labels (`in-progress`, `session:*`) are not here, because the claim is its own record (the comment).
 */
const HOLD_LABEL = /^hold:|^(?:pr:hold|blocked|parked|frozen|awaiting-evidence)$/;
const isWaitLabel = (name: string) => name.startsWith(ANSWER_PREFIX) || HOLD_LABEL.test(name);
const CLAIM_RECORD = /\*\*Claim record\*\* -- (claimed|released) by `([^`]+)`/;

export const GITHUB_KINDS: GithubKind[] = ["filed", "opened", "claimed", "released", "labeled", "unlabeled", "ready_for_review", "reviewed", "head_moved", "ci_run",
  "added_to_merge_queue", "removed_from_merge_queue", "merged", "closed"];

/**
 * `gh` counted: `.calls` is how many `gh api` calls were MADE, failed ones included, so a trace can say what it spent.
 */
export function countingGh(gh: Gh): CountedGh {
  const counted: CountedGh = Object.assign((commandArguments: string[]) => {
    counted.calls += 1;
    return gh(commandArguments);
  }, { calls: 0 });
  return counted;
}

/** The timeline events that need nothing read from them but their time and actor. */
const PLAIN: GithubKind[] = ["ready_for_review", "added_to_merge_queue", "closed"];

/**
 * What GitHub saw of these rows and pull requests, as trace events. It reads only through `gh`, so a test can hand it fixtures.
 * REST only: `gh pr view` would spend the GraphQL budget.
 * @param input the rows and pull requests to read, and how to read them
 * @param input.rows the row numbers, read as issues
 * @param input.prs the pull request numbers
 * @param input.repo the repository, as `owner/name`
 * @param input.gh the `gh api` reader: given the arguments, it returns the parsed JSON
 */
export function readGithubEvents({ rows, prs, repo, gh }: GithubEventsInput): TraceEvent[] {
  const subjects = [...rows.map((number) => ({ number, isPull: false })), ...prs.map((number) => ({ number, isPull: true }))];
  return subjects.flatMap((subject) => eventsOfSubject({ subject, repo, gh }));
}

/**
 * Everything GitHub holds for one row or pull request. A pull request asks `pulls`, because its issue record can read a second after its own creation time.
 * CI runs are not in the timeline, so each head the timeline names is asked for. The board status is not read: it is a GraphQL project field.
 * @param input the row or pull request to read
 * @param input.subject the number, and whether it is a pull request
 * @param input.repo the repository, as `owner/name`
 * @param input.gh the `gh api` reader
 */
function eventsOfSubject({ subject, repo, gh }: SubjectRead) {
  const issue = issueOf(gh([`repos/${repo}/${subject.isPull ? "pulls" : "issues"}/${subject.number}`]));
  const timeline = timelineOf(readPages(gh, `repos/${repo}/issues/${subject.number}/timeline`, (reply) => reply), `the timeline of ${repo}#${subject.number}`);
  const born = record({ subject, repo, kind: subject.isPull ? "opened" : "filed", key: "once", fields: { at: timeOf(issue.created_at, `#${subject.number}`), actor: issue.user?.login ?? undefined,
    ...(subject.isPull && { draft: openedAsDraft({ pull: issue, timeline }) ?? undefined }) } });
  const events = [born, ...eventsOfTimeline({ subject, repo, timeline })];
  if (!subject.isPull) return events;
  for (const sha of headsOf(timeline)) {
    events.push(...eventsOfCheckRuns({ subject, repo, checkRuns: checkRunsAt(gh, repo, sha) }));
  }
  return events;
}

const checkRunsAt = (gh: Gh, repository: string, sha: string) => everyItemShaped<CheckRun>(readPages(gh, `repos/${repository}/commits/${sha}/check-runs`, checkRunsOf), `the check runs of ${repository}@${sha}`).map((run) => presentFields<CheckRun>(run));

const issueOf = (reply: unknown): IssueReply => (isShaped<IssueReply>(reply) ? presentFields<IssueReply>(reply) : {});

const timelineOf = (items: unknown[], path: string) => everyItemShaped<TimelineEvent>(items, path).map((raw) => presentFields<TimelineEvent>(raw));

const checkRunsOf: PageItems = (reply) => (isShaped<CheckRunsReply>(reply) ? reply.check_runs : undefined);

/**
 * Every item of a paged list. `items` picks the list out of one reply.
 * A call that fails throws, and so does a list needing more than `MAX_PAGES` pages: an empty answer from a failed call would print a trace that silently lacks the reviews, and a truncated one would look complete.
 * @param gh the `gh api` reader
 * @param path the API path, without its paging query
 * @param items picks the list out of one reply
 */
function readPages(gh: Gh, path: string, items: PageItems): unknown[] {
  const all: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const got = appendPage(all, items(gh([`${path}?per_page=${PAGE}&page=${page}`])), path);
    if (got.length < PAGE) return all;
  }
  throw new Error(`gh api ${path}: more than ${MAX_PAGES} pages; refusing to print a trace that stops part way`);
}

function appendPage(all: unknown[], got: unknown, path: string): unknown[] {
  if (!Array.isArray(got)) throw new TypeError(`gh api ${path}: the reply carried no list where one was expected`);
  all.push(...got);
  return got;
}

function timeOf(iso: string | undefined, what: string): number {
  const at = Date.parse(iso ?? "");
  if (Number.isNaN(at)) throw new TypeError(`GitHub gave ${what} no readable time (${iso}): refusing to place it in a trace by a guess`);
  return at;
}

/**
 * The fields every GitHub record shares. `session` is the SOURCE, because no session of ours performed the act as far as the store knows (the claimant, where there is
 * one, is in `claimant`). `key` is what makes the record this one and no other.
 * @param input the record to make
 * @param input.subject the row or pull request the record is about
 * @param input.repo the repository, as `owner/name`
 * @param input.kind what GitHub saw
 * @param input.key what makes the record this one and no other
 * @param input.fields the record's own fields, its time first
 */
function record({ subject, repo, kind, key, fields }: RecordInput): TraceEvent {
  return { id: `gh:${repo}#${subject.number}:${kind}:${key}`, kind, source: "github", session: "github", row: subject.isPull ? null : subject.number,
    pr: subject.isPull ? subject.number : null, repo: null, cause: null, causeKey: null, wakeId: null, actor: undefined, ...fields };
}

/**
 * The records of one issue or pull request's timeline. `seq` is GitHub's event id: `merged`, `closed` and `removed_from_merge_queue` share a second, and the id is the order GitHub wrote them in.
 * It breaks ties in `eventsForRow` and means nothing across seconds.
 * @param input the timeline to read, and the subject it belongs to
 * @param input.subject the row or pull request
 * @param input.repo the repository, as `owner/name`
 * @param input.timeline the timeline events, as GitHub lists them
 */
export function eventsOfTimeline({ subject, repo, timeline }: TimelineInput) {
  const merged = timeline.find((raw) => raw.event === "merged");
  const mergedAt = merged ? timeOf(merged.created_at, "a merge") : null;
  return timeline.flatMap((raw) => {
    const made = fromTimeline(raw, { mergedAt });
    return made ? [record({ subject, repo, kind: made.kind, key: made.key, fields: { ...made.fields, ...(Number.isSafeInteger(raw.id) && { seq: raw.id }) } })] : [];
  });
}

/**
 * The record one timeline event makes, or `null` when it is not one this store holds (a cross-reference, a milestone, a label that is not a wait).
 * @param raw the timeline event
 * @param input the merge time, when the pull request has merged
 * @param input.mergedAt when the pull request merged, or `null`
 */
function fromTimeline(raw: TimelineEvent, { mergedAt }: MergeContext): MadeRecord | null {
  const actor: string | undefined = raw.actor?.login ?? undefined;
  const plain = PLAIN.find((kind) => kind === raw.event);
  if (plain) return { kind: plain, key: String(raw.id), fields: { at: timeOf(raw.created_at, plain), actor } };
  return fromChangeEvent(raw, actor) ?? fromMergeEvent(raw, actor, mergedAt);
}

/**
 * The record of a timeline event about what the pull request or row says or holds: a review, a head, a wait label or a claim comment.
 * @param raw the timeline event
 * @param actor the login that did it, left out when there is none
 */
function fromChangeEvent(raw: TimelineEvent, actor?: string): MadeRecord | null {
  switch (raw.event) {
    case "reviewed": { return reviewedRecord(raw); }
    case "committed": { return committedRecord(raw); }
    case "head_ref_force_pushed": { return forcePushRecord(raw, actor); }
    case "labeled": case "unlabeled": { return waitLabelRecord(raw, actor); }
    case "commented": { return fromComment(raw); }
    default: { return null; }
  }
}

/**
 * The record of a timeline event about the merge of a pull request: the merge itself, or a leave of the merge queue.
 * @param raw the timeline event
 * @param actor the login that did it, left out when there is none
 * @param mergedAt when the pull request merged, or `null`
 */
function fromMergeEvent(raw: TimelineEvent, actor: string | undefined, mergedAt: number | null): MadeRecord | null {
  switch (raw.event) {
    case "merged": { return mergedRecord(raw, actor); }
    case "removed_from_merge_queue": { return removedRecord(raw, mergedAt, actor); }
    default: { return null; }
  }
}

/**
 * A review is at a head: the same review id at another head is another fact, so the head is in the key.
 * @param raw the timeline event of the review
 */
function reviewedRecord(raw: TimelineEvent): MadeRecord {
  return { kind: "reviewed", key: `${raw.id}:${raw.commit_id ?? null}`, fields: { at: timeOf(raw.submitted_at, "a review"), actor: raw.user?.login ?? undefined,
    state: String(raw.state).toUpperCase(), headSha: raw.commit_id } };
}

/**
 * A head moved at its commit's date, because the timeline carries no push event.
 * @param raw the timeline event of the commit
 */
function committedRecord(raw: TimelineEvent): MadeRecord {
  return { kind: "head_moved", key: String(raw.sha), fields: { at: timeOf(raw.committer?.date ?? raw.author?.date, `commit ${raw.sha}`), headSha: raw.sha } };
}

function forcePushRecord(raw: TimelineEvent, actor?: string): MadeRecord {
  return { kind: "head_moved", key: `force:${raw.id}`, fields: { at: timeOf(raw.created_at, "head_ref_force_pushed"), actor, headSha: raw.commit_id } };
}

function mergedRecord(raw: TimelineEvent, actor?: string): MadeRecord {
  return { kind: "merged", key: String(raw.id), fields: { at: timeOf(raw.created_at, "a merge"), actor, mergeSha: raw.commit_id } };
}

/**
 * A queue exit within MERGE_REMOVAL_WINDOW_MS of the merge is "merged"; any other exit is "unmerged" (an ejection, or a person taking the pull request out).
 * GitHub writes removed_from_merge_queue for both.
 * @param raw the timeline event of the exit
 * @param mergedAt when the pull request merged, or `null`
 * @param actor the login that took it out, left out when there is none
 */
function removedRecord(raw: TimelineEvent, mergedAt: number | null, actor?: string): MadeRecord {
  const at = timeOf(raw.created_at, "removed_from_merge_queue");
  const outcome = mergedAt !== null && Math.abs(at - mergedAt) <= MERGE_REMOVAL_WINDOW_MS ? "merged" : "unmerged";
  return { kind: "removed_from_merge_queue", key: String(raw.id), fields: { at, actor, outcome } };
}

function waitLabelRecord(raw: TimelineEvent, actor?: string): MadeRecord | null {
  const kind = raw.event === "unlabeled" ? "unlabeled" : "labeled";
  const name = raw.label?.name ?? "";
  return isWaitLabel(name) ? { kind, key: String(raw.id), fields: { at: timeOf(raw.created_at, kind), actor, name } } : null;
}

/**
 * A claim-record comment is a claim or a release; any other comment is not this store's.
 * @param raw the timeline event of the comment
 */
function fromComment(raw: TimelineEvent): MadeRecord | null {
  const body = String(raw.body ?? "");
  const claim = body.includes(CLAIM_RECORD_MARKER) ? CLAIM_RECORD.exec(body) : null;
  if (!claim) return null;
  return { kind: claim[1] === "claimed" ? "claimed" : "released", key: String(raw.id),
    fields: { at: timeOf(raw.created_at, "a claim record"), actor: raw.user?.login ?? raw.actor?.login ?? undefined, claimant: claim[2] } };
}

/**
 * The CI runs one head's check-runs reply holds. A run still going is its own record (id by status), so a later read adds its completion and rewrites nothing.
 * @param input the check-runs of one head, and the subject they ran for
 * @param input.subject the row or pull request
 * @param input.repo the repository, as `owner/name`
 * @param input.checkRuns the check-runs of one head, as GitHub lists them
 */
export function eventsOfCheckRuns({ subject, repo, checkRuns }: CheckRunsInput) {
  return checkRuns.map((run) => {
    const startedAt = timeOf(run.started_at, `check-run ${run.id}`);
    const completedAt = run.completed_at ? timeOf(run.completed_at, `check-run ${run.id}`) : undefined;
    return record({ subject, repo, kind: "ci_run", key: `${run.id}:${run.status}`, fields: { at: completedAt ?? startedAt, name: run.name, status: run.status,
      state: run.conclusion ?? undefined, startedAt, completedAt, headSha: run.head_sha } });
  });
}

/**
 * Every head the timeline names, first seen first: where a CI run could have happened.
 * @param timeline the timeline events of the pull request
 */
function headsOf(timeline: TimelineEvent[]): string[] {
  const named = timeline.flatMap((raw) => headOf(raw) || []);
  return [...new Set(named)];
}

/**
 * The head a timeline event names, when its kind names one.
 * @param raw the timeline event
 */
function headOf(raw: TimelineEvent) {
  if (raw.event === "committed") return raw.sha;
  return raw.event === "head_ref_force_pushed" || raw.event === "reviewed" ? raw.commit_id : undefined;
}

/**
 * Whether a pull request was OPENED as a draft: `true`, `false`, or `null` when this read cannot say (never `false` for "not read").
 * The pull object's `draft` is the state NOW, so a draft marked ready later reads `false` there; the timeline's first draft/ready event says what it was at the
 * opening (`ready_for_review` first: a draft; `convert_to_draft` first: ready), and only a pull request with neither is still in the state it was opened in.
 * @param input the pull request and its timeline
 * @param input.pull the pull request as GitHub reads it now
 * @param input.timeline the timeline events of the pull request
 */
export function openedAsDraft({ pull, timeline }: DraftInput): boolean | null {
  const firstSwitch = timeline.find((raw) => raw.event === "ready_for_review" || raw.event === "convert_to_draft")?.event;
  if (firstSwitch) return firstSwitch === "ready_for_review";
  return typeof pull.draft === "boolean" ? pull.draft : null;
}
