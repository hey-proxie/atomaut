/**
 * What a payload names: the number and the sha, read from where each event type keeps them.
 */

import type { CheckObject, Subject, WebhookPayload } from "../event-receiver.types.ts";

export const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);

/**
 * The pull request a check or workflow event names first, else `null`.
 * @param object the check or workflow payload
 */
const firstPullRequest = (object: CheckObject | undefined) => numberOrNull(Array.isArray(object?.pull_requests) ? object.pull_requests[0]?.number : null);

/**
 * `number` and `sha` of a payload, by event type: what the event names, `null` where it names nothing.
 * @param event the event type, from the X-GitHub-Event header
 * @param payload the decoded JSON body
 */
export function subjectOf(event: string, payload: WebhookPayload): Subject {
  switch (event) {
    case "pull_request":
    case "pull_request_review": { return pullRequestSubject(payload); }
    case "issues":
    case "issue_comment": { return issueSubject(payload); }
    default: { return checkOrMergeSubject(event, payload); }
  }
}

function pullRequestSubject(payload: WebhookPayload): Subject {
  return { number: numberOrNull(payload.pull_request?.number ?? payload.number), sha: textOrNull(payload.pull_request?.head?.sha) };
}

function issueSubject(payload: WebhookPayload): Subject {
  return { number: numberOrNull(payload.issue?.number), sha: null };
}

function checkOrMergeSubject(event: string, payload: WebhookPayload): Subject {
  switch (event) {
    case "check_suite": { return checkSubject(payload.check_suite); }
    case "check_run": { return checkSubject(payload.check_run); }
    case "workflow_run": { return checkSubject(payload.workflow_run); }
    default: { return { number: null, sha: textOrNull(payload.merge_group?.head_sha) }; }
  }
}

function checkSubject(object: CheckObject | undefined): Subject {
  return { number: firstPullRequest(object), sha: textOrNull(object?.head_sha) };
}
