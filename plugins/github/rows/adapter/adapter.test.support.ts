/** The stub `run` and the issue answers the adapter's tests share, with the adapter built on core's own helpers. */

import { rowsHelpers } from "../../../../src/plugins/handed-to-plugins/rows-helpers.ts";
import type { ItemRef } from "../../../../src/ticket-port/port.types.ts";
import { type GithubAdapterOptions, githubTicketAdapter as adapterOver } from "../adapter.ts";
import type { Calls, StubAnswer } from "../adapter.types.ts";

export const HELPERS = rowsHelpers();
export const githubTicketAdapter = (options: GithubAdapterOptions) => adapterOver(options, HELPERS);
export const SCOPE = "a11ign/agent-org";
export const ROW: ItemRef = { tracker: "github", scope: SCOPE, id: 484 };
/** The board a node says it is an item of, by number: the project's own, never a copy of it. */
export const BOARD = HELPERS.board.number;

/** A `gh` stub that answers each call from `answers` by the first matching predicate, and records every argv. */
export function stub(answers: StubAnswer[]) {
  const calls: Calls = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const answer = answers.find((a) => a.when(arguments_));
    if (answer === undefined) throw new Error(`the stub was asked something it has no answer for: ${arguments_.slice(0, 3).join(" ")}`);
    if (Error.isError(answer.reply)) throw answer.reply;
    return answer.reply;
  };
  return { run, calls };
}

export const isItemRead = (arguments_: string[]) => arguments_[0] === "api" && arguments_[1] === "graphql" && arguments_.some((a) => a.startsWith("number="));

/**
 * One issue as the item query returns it. `status` is the Status on the board named by `board`.
 * @param options the issue's fields, each with a default
 * @param options.labels the names of its labels
 * @param options.status its Status on the board, or null when it has none
 * @param options.timeline its timeline events
 * @param options.body its body text
 */
export function issue({ labels = ["ready"], status = "Ready", timeline = [] as unknown[], body = "A row." } = {}) {
  return { data: { repository: { issue: {
    number: 484, title: "A ticket port exists", body, state: "OPEN", createdAt: "2026-10-09T10:00:00Z", author: { login: "a11ign-ai-leads" },
    labels: { nodes: labels.map((name) => ({ name })) },
    projectItems: { nodes: [{ project: { number: BOARD }, fieldValueByName: status === null ? null : { name: status } }] },
    parent: { number: 4505, repository: { nameWithOwner: "a11ign/a11ign" } },
    subIssues: { nodes: [] },
    blockedBy: { nodes: [{ number: 4510, state: "CLOSED", repository: { nameWithOwner: "a11ign/a11ign" } }, { number: 9, state: "OPEN", repository: { nameWithOwner: SCOPE } }] },
    closedByPullRequestsReferences: { nodes: [{ number: 700, repository: { nameWithOwner: SCOPE } }] },
    timelineItems: { nodes: timeline },
  } } } };
}
