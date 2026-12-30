/** The writes of a decision comment and of a blocked-by edge. */

import type { Decision, ItemRef } from "../../../../src/ticket-port/port.types.ts";
import type { Repository } from "../adapter.types.ts";
import { TRACKER } from "./tracker.ts";

/** The words a decision header may carry: a header is a statement of who decided, so one that cannot be written truthfully is not written. */
const HEADER_WORD =/^[A-Za-z0-9._-]{1,64}$/;

export function postDecisionOf(run: Repository["run"], target: ItemRef, decision: Decision): string {
  for (const [field, value] of [["role", decision.role], ["runId", decision.runId], ["kind", decision.kind]] as const) {
    if (!HEADER_WORD.test(value)) throw new Error(`postDecision: \`${field}\` must be 1-64 characters of [A-Za-z0-9._-], got ${JSON.stringify(value)}`);
  }
  const body = `${decision.text.trimEnd()}\n\n<!-- decision-kind: ${decision.kind} -->\n<!-- decided-by: ${decision.role} run: ${decision.runId} -->`;
  const out = run(["issue", "comment", String(target.id), "--repo", target.scope, "--body", body]).trim();
  return /#issuecomment-(\d+)/.exec(out)?.[1] ?? out;
}

export function addBlockerOf(run: Repository["run"], target: ItemRef, blocker: ItemRef): void {
  if (target.tracker !== TRACKER || blocker.tracker !== TRACKER) throw new Error(`addBlocker: only ${TRACKER} items can be linked, got ${target.tracker} and ${blocker.tracker}`);
  const databaseId = run(["api", `repos/${blocker.scope}/issues/${blocker.id}`, "--jq", ".id"]).trim();
  if (!/^\d+$/.test(databaseId)) throw new Error(`addBlocker: could not read the database id of ${blocker.scope}#${blocker.id}, so no edge was written`);
  run(["api", "--method", "POST", `repos/${target.scope}/issues/${target.id}/dependencies/blocked_by`, "-F", `issue_id=${databaseId}`]);
}
