#!/usr/bin/env node
// @ts-check
/**
 * This file has no `--allow-held` flag: a PR hold can be handed over with `pnpm run pr:release` and then `pr:hold`, so a flag would be a silent bypass standing in for an action that leaves a record. The escape hatch is taking the hold.
 */
import { holdersOf, HOLD_PREFIX } from "../pulls/pr-hold-state.ts";
import type { PullNumber } from "./pr-hold-rule.types.ts";

/**
 * A hold is the `hold:*` label on the PR, not `session:*` (which also marks row ownership) and not a row's claim: the other party cannot see from outside that a PR is being worked on, and a label on the PR is the record where an agreement in a message is not.
 * `holdersOf` in `pr-hold-state.ts` is the one predicate that `pr-hold`, `arm-pr` and `auto-arm-sweep` all read, so the fact has one spelling.
 * @param pr the PR being checked
 * @param pr.number the PR's number, as it is named in the message
 * @param prLabels the labels on the PR
 * @param session who is running this check; null means every holder is somebody else
 */
export function prHoldReasons(pr: PullNumber, prLabels: string[], session: string | null): string[] {
  const holders = holdersOf(prLabels)
    .map((label) => label.slice(HOLD_PREFIX.length))
    .filter((held) => held !== session);
  if (holders.length === 0) return [];
  return [`#${pr.number} IS HELD by ${holders.join(", ")}${session ? `, and you are ${session}` : ""}.\n`
    + "  They are working on it now -- updating, rebasing or about to arm it. Pushing into a PR somebody\n"
    + "  else holds is how #258 nearly reverted a merged PR's content inside an unrelated branch.\n"
    + "  Ask them to hand it back, or take it with `pnpm run pr:hold` once they have released it."];
}
