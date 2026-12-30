import type { TicketSource } from "../../../src/plugins/contracts/tracker.types.ts";
import type { AutomaticCompletionUndo } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { fetchAllPages } from "../client.ts";
import type { IssueJson } from "../index.types.ts";
import { DONE } from "../mapping.ts";
import { BEFORE_WORK, currentState, moveIssueFrom, restoreIssueState, writeState } from "../moves.ts";
import type { Scope } from "./scope.types.ts";
import type { CloseEvent } from "./state-changes.types.ts";

/**
 * The state moves: a worker starting, the move put back, completion, and undoing GitHub's own completion.
 * The board's bodies name the key (`Closes GH-12`), which GitHub does not read, so the board's `complete` closes the ticket once its pull request merges.
 * @param scope the repository's shared reads and writes
 */
export function stateOperations(scope: Scope): Required<Pick<TicketSource, "moveToWorkingState" | "restoreState" | "complete" | "undoAutomaticCompletion">> {
  return {
    moveToWorkingState: async (key, state) => moveIssueFrom(scope.at, await scope.issueOf(key), { name: state, from: BEFORE_WORK }),
    restoreState: async (key, move) => restoreIssueState(scope.at, await scope.issueOf(key), move),
    complete: completeOperation(scope),
    undoAutomaticCompletion: undoAutomaticCompletionOperation(scope),
  };
}

function completeOperation(scope: Scope): Required<TicketSource>["complete"] {
  return async (key, comment) => {
    const issue = await scope.issueOf(key);
    if (issue.state !== "open") return null;
    await scope.postComment(issue.number, comment);
    await writeState(scope.at, issue, DONE);
    return null;
  };
}

function undoAutomaticCompletionOperation(scope: Scope): Required<TicketSource>["undoAutomaticCompletion"] {
  return async (key, comment): Promise<AutomaticCompletionUndo> => {
    const issue = await scope.issueOf(key);
    if (currentState(issue).type !== "completed") return { reopened: null, by: "none", note: null };
    const by = await findCloser(scope, issue);
    if (by !== "integration") return { reopened: null, by, note: by === "unknown" ? "GitHub holds no event that closed the issue" : null };
    await scope.call("PATCH", `${scope.base}/issues/${issue.number}`, { state: "open" });
    await scope.postComment(issue.number, comment);
    return { reopened: { from: currentState(issue).name, to: currentState({ ...issue, state: "open", state_reason: null }).name }, by, note: null };
  };
}

/**
 * Who closed a completed issue: GitHub from a commit or a pull request, or an app, is the integration; a person is anyone else. The board's own `complete` is a person's.
 * @param scope the repository's shared reads and writes
 * @param issue the completed issue
 */
async function findCloser(scope: Scope, issue: IssueJson): Promise<AutomaticCompletionUndo["by"]> {
  const events = await fetchAllPages<CloseEvent>(scope.at.client, `${scope.base}/issues/${issue.number}/events`);
  const closed = events.findLast(({ event }) => event === "closed");
  if (closed === undefined) return "unknown";
  return closed.commit_id !== null || closed.actor?.type === "Bot" ? "integration" : "person";
}
