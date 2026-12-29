/**
 * The wait reads of the org-health tick (the states of the items a wait names, and the stale waits) and the lifts the gate makes on a hold whose wait is now true.
 */
import type { RefFact } from "../../holds/wait-condition.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { GhRun } from "../index.types.ts";
import { defaultRun } from "../reads/read-memo-and-exit/gh-runs.ts";
import { epochOrNull } from "./tick-read-scope.ts";
import type { RawRef,WaitRefLocation } from "./wait-reads-and-hold-lifts.types.ts";

/**
 * ONE REFERENCED ITEM'S STATE, or `null` when it could not be read: NEVER "closed" -- a refused read says nothing about the item.
 * @param ref the referenced item: its repository, `null` for the home one, and its number
 * @param ref.repo the repository, `null` for the home one
 * @param ref.number the item's number
 * @param run runs a `gh` command
 */
export function readWaitRef(ref: WaitRefLocation, run: GhRun = defaultRun) {
  try {
    return refFactOf(rows().waitRefOf({ repo: ref.repo ?? REPO, number: ref.number, run }));
  } catch {
    return null;
  }
}

/**
 * One item as `gh api repos/<r>/issues/<n>` states it, as a `RefFact`, or `null` for a state it does not know. `merged_at` is on a PULL
 * REQUEST's issue record only, and it is what tells a merge from a close.
 * @param raw the item's record as `gh api` returns it
 */
export function refFactOf(raw: RawRef | null): RefFact | null {
  const labels = (raw?.labels ?? []).map((label) => String((typeof label === "string" ? undefined : label?.name) ?? label));
  const changedAt = epochOrNull(raw?.updated_at);
  if (raw?.state === "open") return { state: "open", labels, resolvedAt: null, changedAt };
  if (raw?.state !== "closed") return null;
  return { state: raw.merged_at ? "merged" : "closed", labels, resolvedAt: epochOrNull(raw.merged_at) ?? epochOrNull(raw.closed_at), changedAt };
}
