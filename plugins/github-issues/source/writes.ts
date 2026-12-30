import type { TicketSource } from "../../../src/plugins/contracts/tracker.types.ts";
import { CLAIM_PREFIX } from "../issues.ts";
import type { Scope } from "./scope.types.ts";
import type { BlockerLink } from "./writes.types.ts";

/**
 * The writes that change no state: comments, the ticket's text, claims and blocking relations.
 * It writes only what the board hands the tracker, as the Linear plugin does.
 * @param scope the repository's shared reads and writes
 */
export function writeOperations(scope: Scope): Required<Pick<TicketSource, "comment" | "updateTicketText" | "claim" | "claims" | "addBlockers">> {
  return {
    comment: async (key, body) => {
      const issue = await scope.issueOf(key);
      await scope.postComment(issue.number, body);
    },
    updateTicketText: updateTextOperation(scope),
    claim: claimOperation(scope),
    claims: claimsOperation(scope),
    addBlockers: addBlockersOperation(scope),
  };
}

function updateTextOperation(scope: Scope): Required<TicketSource>["updateTicketText"] {
  return async (key, text) => {
    const issue = await scope.issueOf(key);
    await scope.call("PATCH", `${scope.base}/issues/${issue.number}`, { ...(text.title !== undefined && { title: text.title }), ...(text.description !== undefined && { body: text.description }) });
  };
}

function claimOperation(scope: Scope): Required<TicketSource>["claim"] {
  return async (key, claimant) => {
    const issue = await scope.issueOf(key);
    if ((await scope.fetchClaimant(issue.number)) !== claimant) await scope.postComment(issue.number, `${CLAIM_PREFIX}${claimant}`);
  };
}

function claimsOperation(scope: Scope): Required<TicketSource>["claims"] {
  return async (keys) => {
    const claimants = await scope.fetchByKey(keys, (issue) => scope.fetchClaimant(issue.number));
    return new Map([...claimants].flatMap(([key, claimant]) => (claimant === null ? [] : [[key, claimant] as const])));
  };
}

function addBlockersOperation(scope: Scope): Required<TicketSource>["addBlockers"] {
  return (key, blockerKeys) => addBlockersTo(scope, key, blockerKeys);
}

async function addBlockersTo(scope: Scope, key: string, blockerKeys: readonly string[]): Promise<void> {
  const issue = await scope.issueOf(key);
  const blockers = await scope.fetchBlockedBy(issue.number);
  const held = new Set(blockers.map(({ id }) => id));
  for (const blockerKey of blockerKeys) {
    await addBlockerIfMissing({ scope, issue, held }, blockerKey);
  }
}

async function addBlockerIfMissing({ scope, issue, held }: BlockerLink, blockerKey: string): Promise<void> {
  const blocker = await scope.issueOf(blockerKey);
  if (held.has(blocker.id)) return;
  await scope.call("POST", `${scope.base}/issues/${issue.number}/dependencies/blocked_by`, { issue_id: blocker.id });
  held.add(blocker.id);
}
