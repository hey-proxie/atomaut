// @ts-check
import type { StateMove, TicketMissing } from "../../src/plugins/contracts/tracker.ts";
import { callGitHub } from "./client.ts";
import { fetchIssue, labelNames, repositoryPath } from "./issues.ts";
import type { IssueJson, Repository } from "./index.types.ts";
import { isOpenState, isStateLabel, labelOfState, stateNamed, stateOf } from "./mapping.ts";
import type { WorkflowState } from "./index.types.ts";
import type { MoveOutcome, MoveRequest } from "./moves.types.ts";

/** The `state_reason` GitHub closes an issue with for each closed state. */
const CLOSE_REASONS: Readonly<Record<string, string>> = Object.freeze({ completed: "completed", canceled: "not_planned", duplicate: "duplicate" });

/** The state types a plan moves a ticket on from: new work only. */
export const BEFORE_PLANNING: ReadonlySet<string> = new Set(["backlog"]);
/** The state types a worker starting moves a ticket on from: any work not yet started, a planned ticket included. */
export const BEFORE_WORK: ReadonlySet<string> = new Set(["backlog", "unstarted"]);

/**
 * The workflow state an issue is in.
 * @param issue the issue as GitHub returned it
 */
export const currentState = (issue: IssueJson): WorkflowState => stateOf(issue, labelNames(issue));

/** `message` as an error that says the ticket does not exist, which the board reads as data (tracker contract, `TicketMissing`, HEY-272). */
const missingTicket = (message: string): TicketMissing => Object.assign(new Error(message), { ticketMissing: true as const });

/**
 * The issue a key names, or a thrown refusal naming the key: a write to a ticket the repository has none of is an error.
 * @param at the repository the issue lives in
 * @param number the issue number, or null when the key names none
 * @param key the ticket key, named in the refusal
 */
export async function fetchIssueOrThrow(at: Repository, number: number | null, key: string): Promise<IssueJson> {
  const issue = number === null ? null : await fetchIssue(at, number);
  if (issue === null) throw missingTicket(`GitHub Issues: ${at.owner}/${at.repo} has no issue for ${key}`);
  return issue;
}

/**
 * What a state name the workflow lacks is said as: the ticket keeps its state.
 * @param name the state name the workflow does not have
 */
const unknownState = (name: string): string => `the GitHub Issues workflow has no state named ${JSON.stringify(name)}, so the ticket keeps its state`;

/**
 * Moves the issue to the state named `name` when its state's type is one of `from`, and answers the move made, or null, with a note when the name is not a state of the workflow.
 * @param at the repository the issue lives in
 * @param issue the issue to move
 * @param request the state to move it to, and the state types the move starts from
 * @param request.name the name of the state to move it to
 * @param request.from the state types the move starts from
 */
export async function moveIssueFrom(at: Repository, issue: IssueJson, { name, from }: MoveRequest): Promise<MoveOutcome> {
  const target = stateNamed(name);
  if (target === undefined) return { moved: null, note: unknownState(name) };
  const current = currentState(issue);
  if (!from.has(current.type) || current.name === target.name) return { moved: null, note: null };
  await writeState(at, issue, target);
  return { moved: { from: current.name, to: target.name }, note: null };
}

/**
 * Puts `issue` in `target`: its labels for an open state, its open or closed state for every one.
 * A closed issue keeps its labels, so reopening it later puts it back in the state it was in.
 * @param at the repository the issue lives in
 * @param issue the issue to write
 * @param target the workflow state to put it in
 */
export async function writeState(at: Repository, issue: IssueJson, target: WorkflowState): Promise<void> {
  const path = `${repositoryPath(at)}/issues/${issue.number}`;
  if (!isOpenState(target)) {
    await callGitHub(at.client, "PATCH", { path, body: { state: "closed", state_reason: CLOSE_REASONS[target.type] } });
    return;
  }
  const stateLabels = labelNames(issue).filter(isStateLabel);
  for (const label of stateLabels) await callGitHub(at.client, "DELETE", { path: `${path}/labels/${encodeURIComponent(label)}` });
  const label = labelOfState(target);
  if (label !== null) await callGitHub(at.client, "POST", { path: `${path}/labels`, body: { labels: [label] } });
  if (issue.state !== "open") await callGitHub(at.client, "PATCH", { path, body: { state: "open" } });
}

/**
 * Puts the issue back in `move.from` while it is still in `move.to`, and answers a note when the workflow has no state `move.from`.
 * @param at the repository the issue lives in
 * @param issue the issue to move back
 * @param move the move to undo
 */
export async function restoreIssueState(at: Repository, issue: IssueJson, move: StateMove): Promise<string | null> {
  const back = stateNamed(move.from);
  if (back === undefined) return unknownState(move.from);
  if (currentState(issue).name === move.to) await writeState(at, issue, back);
  return null;
}
