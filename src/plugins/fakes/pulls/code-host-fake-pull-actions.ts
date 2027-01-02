/**
 * The fake code host's writes to pull requests: the review requests, armed merges, subscriptions, comments, closes, branch updates, stack merges and queue holds a test can see.
 */
import type { ChangeRef } from "../../contracts/code-host.ts";
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { HoldReasonChange } from "../../contracts/code-host/merge-queue.types.ts";
import type { FakeBranchUpdates, FakeCloses, FakePull, FakeQueues, FakeStackMerges, Pulls, Subscriber } from "../repository/code-host-fake-state.types.ts";
import type { ActionRecord, CloseRecord, CommentsScope } from "./code-host-fake-pull-actions.types.ts";

/**
 * The key a removal's failing run is seeded under.
 * @param url the pull request's address
 * @param groupCommit the commit of the merge group the removal named
 */
export const queueFailureKey = (url: string, groupCommit: string): string => `${url}@${groupCommit}`;

/**
 * The port's writes and its subscription.
 * @param pulls every pull request the fake holds, by address
 * @param subscribers the subscribers to events
 * @param record where the armed merges and review requests are recorded
 * @param record.armed the refs whose merge was armed
 * @param record.reviewRequests the review requests made
 */
export function actionsOf(pulls: Pulls, subscribers: Subscriber[], record: ActionRecord): Required<Pick<CodeHost, "requestReview" | "armMerge" | "subscribe">> {
  return { ...requestReviewOf(pulls, record), ...armMergeOf(pulls, record), ...subscribeOf(subscribers) };
}

function requestReviewOf(pulls: Pulls, record: ActionRecord): Required<Pick<CodeHost, "requestReview">> {
  return {
    requestReview(ref, reviewer) {
      pullOf(pulls, ref);
      record.reviewRequests.push({ ref, reviewer });
    },
  };
}

function pullOf(pulls: Pulls, ref: ChangeRef): FakePull {
  const pull = pulls.get(ref.id);
  if (pull === undefined) throw new RangeError(`fake code host: no change ${ref.id}`);
  return pull;
}

function armMergeOf(pulls: Pulls, record: ActionRecord): Required<Pick<CodeHost, "armMerge">> {
  return {
    armMerge(ref) {
      pullOf(pulls, ref).merge.armed = true;
      record.armed.push(ref.id);
      return true;
    },
  };
}

function subscribeOf(subscribers: Subscriber[]): Required<Pick<CodeHost, "subscribe">> {
  return {
    subscribe(filter, handler) {
      const entry = { filter, handler };
      subscribers.push(entry);
      return () => {
        const at = subscribers.indexOf(entry);
        if (at !== -1) subscribers.splice(at, 1);
      };
    },
  };
}

/**
 * The comment on a pull request over what a test seeded. The comment is the account's own, and reads back as a reply of it, as a conversation comment does.
 * @param scope what the test seeded and what the fake reads, and the account the fake acts as
 * @param scope.state what the test seeded for the comments
 * @param scope.pulls every pull request the fake holds, by address
 * @param scope.calls where each read is recorded
 * @param scope.login the account the fake acts as, or null
 */
export function commentsOf(scope: CommentsScope): Required<Pick<CodeHost, "commentOnPull" | "setPullNotice">> {
  return {
    ...noticesOf(scope),
    async commentOnPull(url, comment) {
      scope.calls.push(`commentOnPull ${url}`);
      writeComment(scope, url, comment);
    },
  };
}

function writeComment({ pulls, state, login }: CommentsScope, url: string, comment: string): void {
  const pull = pulls.get(url);
  if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
  if (state.refusals.has(url)) throw new Error(state.refusals.get(url));
  state.posted.push({ url, comment });
  if (login !== null) pull.replies = [...pull.replies, { author: login, at: Date.now(), url: `${url}#comment-${state.posted.length}`, text: comment }];
}

/** The one notice of the account on a pull request, over what a test seeded for the comments (`scope`): it is edited in place. */
function noticesOf(scope: CommentsScope): Required<Pick<CodeHost, "setPullNotice">> {
  return {
    async setPullNotice(url, notice) {
      scope.calls.push(`setPullNotice ${url}`);
      writeNotice(scope, url, notice);
    },
  };
}

function writeNotice({ pulls, state, login }: CommentsScope, url: string, { marker, body }: Parameters<Required<CodeHost>["setPullNotice"]>[1]): void {
  const pull = pulls.get(url);
  if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
  if (state.refusals.has(url)) throw new Error(state.refusals.get(url));
  const own = pull.replies.findLast((reply) => reply.author === login && reply.text.startsWith(marker));
  const written = { author: login ?? "", at: Date.now(), url: `${url}#comment-notice`, text: body };
  pull.replies = own === undefined ? [...pull.replies, written] : pull.replies.map((reply) => (reply === own ? { ...reply, text: body } : reply));
}

/**
 * The close of a pull request over what a test seeded.
 * @param state what the test seeded for the closes
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function closesOf(state: FakeCloses, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "closePull">> {
  return {
    async closePull(url, comment) {
      calls.push(`closePull ${url}`);
      recordClose(state, pulls, { url, comment });
    },
  };
}

function recordClose(state: FakeCloses, pulls: Pulls, close: CloseRecord): void {
  const pull = pulls.get(close.url);
  if (pull === undefined) throw new Error(`fake code host: no pull request ${close.url}`);
  const refusal = state.refusals.get(close.url);
  if (refusal !== undefined) throw new Error(refusal);
  if (pull.state === "closed") return;
  pull.state = "closed";
  state.closed.push(close);
}

/**
 * The update of a pull request's branch over what a test seeded.
 * @param state what the test seeded for the branch updates
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function branchUpdatesOf(state: FakeBranchUpdates, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "updateBranch">> {
  return {
    async updateBranch(url, expectedHead) {
      calls.push(`updateBranch ${url} ${expectedHead}`);
      state.asked.push({ url, expectedHead });
      if (!pulls.has(url)) return { kind: "refused", reason: `fake code host: no pull request ${url}` };
      return state.answers.get(url) ?? { kind: "updated" };
    },
  };
}

/**
 * The stack merge's reads and its request over what a test seeded. A pull request the fake does not hold cannot be read, and is null.
 * @param state what the test seeded for the stack merges
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function stackMergesOf(state: FakeStackMerges, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "stackMergeFactsOf" | "requestStackMerge">> {
  return { ...stackFactsOf(state, pulls, calls), ...stackRequestOf(state, calls) };
}

function stackFactsOf(state: FakeStackMerges, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "stackMergeFactsOf">> {
  return {
    async stackMergeFactsOf(url) {
      calls.push(`stackMergeFactsOf ${url}`);
      const pull = pulls.get(url);
      if (pull === undefined) return null;
      return { stacked: false, base: pull.base, defaultBranch: "main", head: pull.head, settled: pull.state === "merged" ? "merged" : null, refusal: null, ...state.facts.get(url) };
    },
  };
}

function stackRequestOf(state: FakeStackMerges, calls: string[]): Required<Pick<CodeHost, "requestStackMerge">> {
  return {
    async requestStackMerge(request) {
      calls.push(`requestStackMerge ${request.repo}#${request.number}`);
      if (state.requestRefusal !== null) throw new Error(state.requestRefusal);
      state.requests.push(request);
    },
  };
}

/**
 * The merge queue's failure read and the hold over what a test seeded.
 * @param state what the test seeded for the queue
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function queuesOf(state: FakeQueues, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "readQueueFailure" | "holdFromQueue" | "labelHoldReason" | "setDraft">> {
  return { ...queueFailureOf(state, pulls, calls), ...holdOf(state, pulls, calls), ...reasonLabelOf(state, pulls, calls), ...draftOf(pulls, calls) };
}

/** `setDraft` over `pulls`, noted in `calls`. A pull request whose full record the fake cannot read keeps no draft state. */
function draftOf(pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "setDraft">> {
  return {
    async setDraft(url, isDraft) {
      calls.push(`setDraft ${url} ${isDraft}`);
      const pull = pulls.get(url);
      if (pull === undefined) throw new Error(`fake code host: no pull request ${url}`);
      if (pull.record !== null) pull.record = { ...pull.record, draft: isDraft };
      return true;
    },
  };
}

function queueFailureOf(state: FakeQueues, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "readQueueFailure">> {
  return {
    async readQueueFailure(url, groupCommit) {
      calls.push(`readQueueFailure ${url} ${groupCommit}`);
      return pulls.has(url) ? state.failures.get(queueFailureKey(url, groupCommit)) ?? null : null;
    },
  };
}

function holdOf(state: FakeQueues, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "holdFromQueue">> {
  return {
    async holdFromQueue(url, on) {
      calls.push(`holdFromQueue ${url} ${on}`);
      checkHoldAllowed(state, pulls, url);
      state.holds.push({ url, on });
      if (on) state.held.add(url);
      else state.held.delete(url);
      return state.held.has(url) === on;
    },
  };
}

/** `labelHoldReason` over the labels `state` keeps of `pulls`, noted in `calls`: a refused hold (`holdRefusal`) refuses the label too. */
function reasonLabelOf(state: FakeQueues, pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "labelHoldReason">> {
  return {
    async labelHoldReason(url, { put, takeOff }) {
      calls.push(`labelHoldReason ${url} +${put ?? ""} -${takeOff?.join(",") ?? ""}`);
      checkHoldAllowed(state, pulls, url);
      state.reasons.set(url, changedLabels(state.reasons.get(url) ?? [], { put, takeOff }));
      return true;
    },
  };
}

/** `labels` with those to `takeOff` taken off and the one to `put` on. */
function changedLabels(labels: readonly string[], { put, takeOff = [] }: HoldReasonChange): string[] {
  const next = new Set(labels.filter((label) => !takeOff.includes(label)));
  return [...(put === undefined ? next : next.add(put))];
}

function checkHoldAllowed(state: FakeQueues, pulls: Pulls, url: string): void {
  if (!pulls.has(url)) throw new Error(`fake code host: no pull request ${url}`);
  if (state.holdRefusal !== null) throw new Error(state.holdRefusal);
}
