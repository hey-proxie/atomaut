// @ts-check
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { Keywords, TicketText } from "../../src/plugins/contracts/tracker-records.types.ts";
import { attachmentIn, fetchComments, labelNames } from "./issues.ts";
import { priorityOf } from "./mapping.ts";
import { currentState } from "./moves.ts";
import type { IssuesSource, IssuesSourceOptions } from "./source.types.ts";
import { pickOperations } from "./source/pick.ts";
import { planOperations } from "./source/plans.ts";
import { scopeOf } from "./source/scope.ts";
import type { Scope } from "./source/scope.types.ts";
import { stateOperations } from "./source/state-changes.ts";
import { blockersOperation, projectSummariesOperation, pullStatesOperation, readCommentsOperation } from "./source/ticket-reads.ts";
import { writeOperations } from "./source/writes.ts";

/**
 * The GitHub Issues source of one repository, put together from `source/`: the shared reads and writes, the Pick view, the ticket reads, the writes, the state changes and the plans. The download of a ticket's plans stays here.
 */

/**
 * The words GitHub reads in a pull request's body. GitHub closes an issue on merge for any of `closingWords` followed by `#<number>` or the issue's address: close, fix and resolve, each with
 * its -s and -d forms.
 */
const KEYWORDS: Keywords = Object.freeze({ closing: "Closes", nonClosing: "Refs", closingWords: Object.freeze(["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"]) });

/**
 * The GitHub Issues source of one repository.
 * @param options the repository, its client and the pick scope
 */
export function issuesSource(options: IssuesSourceOptions): IssuesSource {
  const scope = scopeOf(options);
  return { keywords: KEYWORDS, ...pickOperations(scope), ...ticketOperations(scope), ...planOperations(scope), ...stateOperations(scope), ...writeOperations(scope) };
}

/**
 * The reads of a ticket and of several by key, and the download of its plans.
 * @param scope the repository's shared reads and writes
 */
function ticketOperations(scope: Scope): Required<Pick<TicketSource, "read" | "download" | "stateTypes" | "texts" | "pullStates" | "blockers" | "projectSummaries" | "readComments">> {
  return {
    read: (key) => scope.fetchTicket(key),
    download: downloadOperation(scope),
    stateTypes: (keys) => scope.fetchByKey(keys, (issue) => currentState(issue).type),
    texts: (keys) => scope.fetchByKey(keys, (issue): TicketText => ({ description: issue.body ?? "", updatedAt: issue.updated_at, priority: priorityOf(labelNames(issue)) })),
    pullStates: pullStatesOperation(scope),
    blockers: blockersOperation(scope),
    projectSummaries: projectSummariesOperation(scope),
    readComments: readCommentsOperation(scope),
  };
}

function downloadOperation(scope: Scope): Required<TicketSource>["download"] {
  return async (ticket, directory) => {
    const issue = await scope.issueOf(ticket.key);
    const comments = await fetchComments(scope.at, issue.number);
    return comments.flatMap((comment) => attachmentIn(comment) ?? []).map(({ name, text }, index) => {
      const path = join(directory, `attachment-${index + 1}-${basename(name)}`);
      writeFileSync(path, text);
      return path;
    });
  };
}
