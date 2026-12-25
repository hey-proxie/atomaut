#!/usr/bin/env node
// @ts-check
import type { PullHead } from "./index.types.ts";
/**
 * A push GitHub has not yet indexed leaves the recorded head on the tip's parent, so every green may belong to an older commit.
 * It is its own rule, not folded into ancestry or staleness, because its remedy is to re-push, where those ask for an update or a re-run.
 * @param pr the pull request as GitHub records it, with its head commit
 * @param pr.headRefOid the commit GitHub has recorded as the head
 * @param branchTip the commit the branch really points at
 */
export function headTipMismatchReason(pr: PullHead, branchTip: string): string[] {
  if (branchTip === pr.headRefOid) return [];
  return [`GITHUB'S HEAD IS NOT THE BRANCH TIP: GitHub recorded ${pr.headRefOid.slice(0, 10)}, the branch's `
    + `real tip is ${branchTip.slice(0, 10)}.\n`
    + "  Every check below belongs to the recorded head, which is not the commit that would actually merge.\n"
    + "  Re-push the branch so GitHub picks up the real tip, then ask again."];
}
