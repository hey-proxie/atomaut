#!/usr/bin/env node
// @ts-check
import { waitingOn, todayIso } from "../holds/waiting-condition.ts";
import { lookup, gh } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import type { BlockedByEdgeLookup, BlockedByEdgeRow, BlockedByEdgeWording } from "./blocked-by-edge-rule.types.ts";

/**
 * `repo` is the tracker the row lives in: the one the project's declaration names for it, or the first when none is.
 *
 * @param issueNumber the row about to be claimed
 * @param options how the lookup runs
 * @param options.run runs the `gh` lookup
 * @param options.repo the repository the row lives in
 * @returns `null` on a failed lookup
 */
export function lookupBlockedByEdge(issueNumber: number, { run = gh, repo: repository = REPO }: BlockedByEdgeLookup = {}): BlockedByEdgeRow | null {
  return lookup(() => rows().blockedByOf({ repo: repository, number: issueNumber, run }));
}

/**
 * `null` means proceed: no open `blockedBy` edge, or the lookup itself failed. FAILS OPEN on a lookup
 * failure, matching B2/B4 -- this protects a session's ability to claim ANYTHING when the network is
 * down, not a verdict about whether the row is genuinely blocked.
 *
 * B2 and B4 do not read a `blockedBy` edge, so this check refuses one, and only the `blockedBy` kind: a `Not-before:` date wait is a different question.
 * There is no override flag: `--blocked-by` releases only B2, and a second bypass would be an unrecorded way to lift the edge. A `blockedBy` edge is lifted
 * with `gh issue edit --remove-blocked-by`, the one removal every reader of the row sees.
 *
 * `repo` names the repository the edge was read from, and is given only for a row of a keyed tracker, since a bare `#12` would read as the first tracker's row 12.
 * @param row the row's `blockedBy` edge, or null when the lookup failed
 * @param options how the refusal is worded
 * @param options.repo the repository the blockers are in, for a keyed tracker
 */
export function blockedByEdgeReason(row: BlockedByEdgeRow | null, { repo: repository = "" }: BlockedByEdgeWording = {}): string | null {
  if (row === null) return null;
  const waiting = waitingOn(row, todayIso());
  if (waiting?.kind !== "row") return null;
  const names = waiting.numbers.map((n) => `${repository}#${n}`).join(", ");
  return `blocked by still-open ${names}: GitHub's own \`blockedBy\` edge names a row this claim must `
    + `wait on. Clear the edge with \`gh issue edit --remove-blocked-by\` once ${names} closes, or close `
    + `it, before claiming.`;
}
