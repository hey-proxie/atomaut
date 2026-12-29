// @ts-check
import type { PullFeedback } from "../contracts/code-host.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import { OPTIONAL_OPERATION_CHECKS } from "./code-host/optional-operation-checks.ts";
import type { CodeHostProbe } from "./code-host/probe.types.ts";
import { ROWS_CHECKS } from "./code-host/rows-checks.ts";
import { ROWS_RULE_CHECKS } from "./code-host/rows-checks/pure-rules.ts";
import type { Subject } from "./rows-support.types.ts";
import { TAIL_CHECKS } from "./rows-tail.ts";
import { expect, hasFunctions, isObject, isString, runChecks } from "./suite.ts";
import type { Conditional, ConformanceResult, Run } from "./suite.types.ts";

export type { CodeHostProbe } from "./code-host/probe.types.ts";

const OPERATIONS = ["repoViewArgs", "repoCloneArgs", "readOwnLogin", "readPullFeedback", "readReplies", "readReviewState", "readPullState", "openPullUrlsOf", "sweepRetargets", "readCheckLog", "rerunFailedChecks", "readReviewClaims", "writeReviewClaim", "readChange", "requestReview", "armMerge", "subscribe"] as const;

const PULL_STATES = new Set(["OPEN", "MERGED", "CLOSED"]);

const isCommentReview = (named: unknown): boolean => named === undefined || named === null || (isObject(named) && isString(named.author) && Number.isFinite(named.at) && isString(named.url));

/**
 * A caller relies on every read answering `null` for "could not ask", never for "there is none", so each read's check asks about a pull request the host does not have and requires `null`.
 */
const ALWAYS: Readonly<Record<string, Run<Subject>>> = {
  "readOwnLogin names the account or answers null": async ({ host }) => {
    const login = (await host.readOwnLogin());
    expect(login === null || (isString(login) && login !== ""), "readOwnLogin() must be a login, or null when it cannot be read");
  },
  "repoViewArgs and repoCloneArgs name the repository they are asked about": ({ host }) => {
    const view = host.repoViewArgs("owner/repo");
    const clone = host.repoCloneArgs("owner/repo", "/work/repo");
    expect(Array.isArray(view) && view.every(isString) && view.includes("owner/repo"), "repoViewArgs must be a list of arguments that names the repository");
    expect(Array.isArray(clone) && clone.every(isString) && clone.includes("owner/repo") && clone.includes("/work/repo"), "repoCloneArgs must be a list of arguments that names the remote and the path");
  },
  "readPullFeedback reads a pull request": async ({ host, probe }) => {
    const feedback = (await host.readPullFeedback(probe.pull, probe.self));
    expect(isObject(feedback), `readPullFeedback(${probe.pull}) must read the pull request the host holds`);
    expect(["open", "merged", "closed"].includes(String(feedback.state)), "feedback.state must be open, merged or closed");
    expectPullFeedbackShape(feedback);
    expectPullFeedbackCheckShapes(feedback);
    expectPullFeedbackQueueShape(feedback);
    expect(isCommentReview(feedback.commentReviewAtHead), "feedback.commentReviewAtHead, when the host says it, must be { author, at, url } or null (contract 4.2)");
    const named = await host.readPullFeedback(probe.pull, probe.self, { reviewComments: [{ author: "ci-bot", startsWith: "Review finished" }] });
    expect(isObject(named) && isCommentReview(named.commentReviewAtHead), "readPullFeedback given review comments must read the pull request, and name its review comment as { author, at, url } or null (contract 4.2)");
  },
  "readPullFeedback answers null for a pull request it cannot read": async ({ host, probe }) => {
    expect((await host.readPullFeedback(probe.missing, probe.self)) === null, "readPullFeedback must answer null for what it cannot read: null is never 'no feedback'");
  },
  "readReplies answers a list of replies, and null for a pull request it cannot read": async ({ host, probe }) => {
    const replies = (await host.readReplies(probe.pull, { since: 0, authors: [probe.self] }));
    expect(Array.isArray(replies) && replies.every((reply) => isString(reply.author) && isString(reply.url) && isString(reply.text) && Number.isFinite(reply.at)), `readReplies(${probe.pull}) must be a list of { author, at, url, text }`);
    expect(replies.every((reply) => reply.author === probe.self), "readReplies must return only the accounts it is asked for");
    const noAccountReplies = await host.readReplies(probe.pull, { since: 0, authors: [] });
    expect(noAccountReplies?.length === 0, "readReplies of no accounts must be an empty list, never a reply of a stranger's");
    const missingReplies = await host.readReplies(probe.missing, { since: 0, authors: [probe.self] });
    expect(missingReplies === null, "readReplies must answer null for what it cannot read: null is never 'no replies'");
  },
  "readPullState names the state or answers null": async ({ host, probe }) => {
    const pullState = await host.readPullState(probe.pull);
    expect(PULL_STATES.has(String(pullState)), `readPullState(${probe.pull}) must be OPEN, MERGED or CLOSED`);
    const missingPullState = await host.readPullState(probe.missing);
    expect(missingPullState === null, "readPullState must answer null for a pull request it cannot read");
  },
  "readReviewState reads the head, the reviews and whether the checks settled": async ({ host, probe }) => {
    const state = (await host.readReviewState(probe.pull));
    expect(isObject(state) && isString(state.head) && Array.isArray(state.reviews) && typeof state.settled === "boolean", `readReviewState(${probe.pull}) must read { head, reviews, settled }`);
    expect(!isObject(state) || state.unrequiredRed === undefined || (Array.isArray(state.unrequiredRed) && state.unrequiredRed.every(isString)), `readReviewState(${probe.pull}) must name unrequiredRed, when it has any, as a list of check names`);
    expect((await host.readReviewState(probe.missing)) === null, "readReviewState must answer null for a pull request it cannot read");
  },
  "openPullUrlsOf lists a repository's open pull requests": async ({ host, probe }) => {
    const urls = (await host.openPullUrlsOf(probe.repository));
    expect(Array.isArray(urls) && urls.every(isString), `openPullUrlsOf(${probe.repository}) must be a list of addresses`);
    expect(urls.includes(probe.pull), `openPullUrlsOf(${probe.repository}) must list the open pull request ${probe.pull}`);
  },
  "sweepRetargets keeps the note of a pull request it cannot read": async ({ host, probe }) => {
    const note = "Needs retarget: kept from the last sweep";
    const notes = await host.sweepRetargets({ urls: [probe.missing], previous: { [probe.missing]: note }, stacked: new Set(["feature/base"]), defaults: new Map(), log: () => undefined });
    expect(notes[probe.missing] === note, "sweepRetargets must keep the note a pull request had when it cannot be read, and ask again on the next sweep");
  },
  "sweepRetargets with no pull requests has no notes": async ({ host }) => {
    const notes = await host.sweepRetargets({ urls: [], previous: {}, stacked: new Set(), defaults: new Map(), log: () => undefined });
    expect(isObject(notes) && Object.keys(notes).length === 0, "sweepRetargets of no pull requests must have no notes");
  },
  "readCheckLog answers null for an address that names no job": async ({ host }) => {
    expect(await host.readCheckLog("https://example.invalid/checks/not-a-job") === null, "readCheckLog must answer null for an address that names no job: null is never 'the log is empty'");
  },
  "rerunFailedChecks of no checks reruns nothing and says so": async ({ host }) => {
    expect(await host.rerunFailedChecks([]) === null, "rerunFailedChecks of no addresses must answer null: there is nothing to refuse");
    expect(await host.rerunFailedChecks(["https://example.invalid/checks/not-a-job"]) === null, "rerunFailedChecks must leave out an address that names no run");
  },
  "readReviewClaims answers the entries of a head, or why it could not": async ({ host, probe }) => {
    const read = await host.readReviewClaims(probe.repository, "0".repeat(40));
    const entries = "entries" in read ? read.entries : undefined;
    expect(isObject(read) && (Array.isArray(entries) !== isString("unreadable" in read ? read.unreadable : undefined)), "readReviewClaims must answer { entries } or { unreadable }, and never both or neither");
    expect(entries === undefined || entries.every((entry) => Number.isFinite(entry.id) && isString(entry.description) && Number.isFinite(entry.created)), "each claim entry must be { id, description, created }");
    expect(!("unreadable" in read) || read.unreadable !== "", "the reason a claim could not be read must say something");
  },
  "subscribe returns the function that cancels it": ({ host }) => {
    let received = 0;
    const cancel = host.subscribe({}, () => { received += 1; });
    expect(typeof cancel === "function", "subscribe() must return the function that cancels it");
    cancel();
    expect(received === 0, "a subscription must not be called with an event that never happened");
  },
};

const CONDITIONAL: Readonly<Record<string, Conditional<Subject>>> = {
  ...ROWS_CHECKS,
  ...TAIL_CHECKS,
  ...ROWS_RULE_CHECKS,
  ...OPTIONAL_OPERATION_CHECKS,
};

/**
 * Runs every check against `host`, so one run reports EVERY way a code host is wrong.
 * @param host the code host to check
 * @param probe what the caller seeds: the pull requests, repositories and login the checks ask about
 * @throws ContractError listing each failed check
 */
export function runCodeHostConformance(host: CodeHost, probe: CodeHostProbe): Promise<ConformanceResult> {
  return runChecks("codeHost", { host, probe }, {
    shape: ({ host: candidate }) => expect(hasFunctions(candidate, OPERATIONS), `a code host is an object with ${OPERATIONS.join(", ")} functions`),
    always: ALWAYS,
    conditional: CONDITIONAL,
  });
}

function expectPullFeedbackShape(feedback: PullFeedback): void {
  expect(Array.isArray(feedback.failing) && Array.isArray(feedback.failures) && Array.isArray(feedback.authors) && Array.isArray(feedback.files), "feedback.failing, failures, authors and files must be lists");
  expect(typeof feedback.conflicting === "boolean" && typeof feedback.filesComplete === "boolean", "feedback.conflicting and filesComplete must be true or false");
  expect(typeof feedback.mergeable === "boolean" && typeof feedback.approvedAtHead === "boolean" && (feedback.head === null || isString(feedback.head)), "feedback.mergeable and approvedAtHead must be true or false, and head a commit or null");
  expect(feedback.reviewDecision === undefined || [null, "approved", "changes-requested", "review-required"].includes(feedback.reviewDecision), "feedback.reviewDecision, when the host says it, must be approved, changes-requested, review-required or null (contract 1.13)");
  expect(feedback.verdictAtHead === undefined || [null, "none", "approved", "changes-requested"].includes(feedback.verdictAtHead), "feedback.verdictAtHead, when the host says it, must be approved, changes-requested or none (contract 1.13; none since 5.12, null before it)");
  expect(feedback.pendingRequired === undefined || (Array.isArray(feedback.pendingRequired) && feedback.pendingRequired.every(isString)), "feedback.pendingRequired, when the host says it, must be a list of check names (contract 1.13)");
  expect(feedback.body === undefined || isString(feedback.body), "feedback.body, when the host says it, must be text (contract 1.13)");
}

function expectPullFeedbackCheckShapes(feedback: PullFeedback): void {
  expect(feedback.running === undefined || (Array.isArray(feedback.running) && feedback.running.every(({ name, startedAt, detailsUrl }) => isString(name) && Number.isFinite(startedAt) && (detailsUrl === null || isString(detailsUrl)))), "feedback.running, when the host says it, must be a list of { name, startedAt, detailsUrl } (contract 4.17)");
  expect(feedback.cancelled === undefined || (Array.isArray(feedback.cancelled) && feedback.cancelled.every(({ name, detailsUrl }) => isString(name) && (detailsUrl === null || isString(detailsUrl)))), "feedback.cancelled, when the host says it, must be a list of { name, detailsUrl } (contract 4.17)");
}

function expectPullFeedbackQueueShape(feedback: PullFeedback): void {
  expect(feedback.queue === undefined || (isObject(feedback.queue) && typeof feedback.queue.queued === "boolean" && Array.isArray(feedback.queue.removals)
    && feedback.queue.removals.every((removal) => isString(removal.reason) && Number.isFinite(removal.at) && (removal.actor === null || isString(removal.actor)) && (removal.groupCommit === null || isString(removal.groupCommit)))),
  "feedback.queue, when the host says it, must be { queued, removals: [{ at, reason, actor, groupCommit }] } (contract 1.21)");
}
