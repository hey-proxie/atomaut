import { basename } from "node:path";

import type { TicketSource } from "../../../src/plugins/contracts/tracker.types.ts";
import { attachmentBody, attachmentIn, fetchComments } from "../issues.ts";
import { BEFORE_PLANNING, moveIssueFrom } from "../moves.ts";
import type { PlanTicket } from "./plans.types.ts";
import type { Scope } from "./scope.types.ts";

/** The largest comment GitHub keeps, less room for the line that names the file. */
const MAX_PLAN_CHARS = 65_000;

/**
 * A plan's files kept as comments, and their removal before a re-plan.
 * @param scope the repository's shared reads and writes
 */
export function planOperations(scope: Scope): Required<Pick<TicketSource, "attachPlan" | "detachPlan">> {
  return {
    attachPlan: attachPlanOperation(scope),
    detachPlan: detachPlanOperation(scope),
  };
}

function attachPlanOperation(scope: Scope): Required<TicketSource>["attachPlan"] {
  return async (key, files, state) => {
    const issue = await scope.issueOf(key);
    const comments = await fetchComments(scope.at, issue.number);
    const attached = new Set(comments.flatMap((comment) => attachmentIn(comment)?.name ?? []));
    const fresh = files.filter((path) => !attached.has(basename(path)));
    for (const file of fresh) await postPlanFile(scope, { key, number: issue.number }, file);
    if (state === null) return null;
    const moved = await moveIssueFrom(scope.at, issue, { name: state, from: BEFORE_PLANNING });
    return moved.note;
  };
}

function detachPlanOperation(scope: Scope): Required<TicketSource>["detachPlan"] {
  return async (key, titles) => {
    const issue = await scope.issueOf(key);
    const comments = await fetchComments(scope.at, issue.number);
    const plans = comments.filter((comment) => titles.includes(attachmentIn(comment)?.name ?? ""));
    for (const comment of plans) await scope.call("DELETE", `${scope.base}/issues/comments/${comment.id}`);
  };
}

/**
 * Keeps `file` as a comment on the `ticket`'s issue, read through `scope`. REFUSES a file longer than a comment keeps.
 * @param scope the repository's shared reads and writes
 * @param ticket the ticket the file is kept on
 * @param ticket.key the ticket's key
 * @param ticket.number the number of the ticket's issue
 * @param file the path of the plan file to keep
 */
async function postPlanFile(scope: Scope, ticket: PlanTicket, file: string): Promise<void> {
  const text = scope.options.readFile(file);
  if (text.length > MAX_PLAN_CHARS) throw new Error(`GitHub Issues: ${basename(file)} is ${text.length} characters, past the ${MAX_PLAN_CHARS} a comment keeps, so it cannot be attached to ${ticket.key}`);
  await scope.postComment(ticket.number, attachmentBody(basename(file), text));
}
