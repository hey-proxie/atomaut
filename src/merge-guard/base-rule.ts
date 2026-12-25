#!/usr/bin/env node
// @ts-check
import type { PullBase } from "./base-rule.types.ts";
/**
 * A pull request based on another open pull request's branch runs no workflow, and branch protection on `main` then protects nothing.
 * @param pr the pull request, with the branch it is based on
 * @param pr.baseRefName the branch the pull request targets
 */
export function baseReason(pr: PullBase) {
  if (pr.baseRefName === "main") return [];
  return [`BASE IS NOT main — it is \`${pr.baseRefName}\`.\n`
    + "  `ci.yml` runs on it (its `pull_request` trigger has no base filter, A11-370), but the merge queue and the\n"
    + "  branch protection cover `main` only, so merging it here lands the work on its base, not on `main`. Re-target\n"
    + "  it at `main`, or merge its base first and let this one be retargeted."];
}
