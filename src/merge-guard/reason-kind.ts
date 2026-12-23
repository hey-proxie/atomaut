#!/usr/bin/env node
// @ts-check
/**
 * One list, not one pattern per rule module: the reasons look alike but are different bugs that `merge-guard.ts`'s reconciliation log must tell apart,
 * and a pattern beside its rule would state each message twice. In a TESTS-FIRST reason `#<n>` is `#?` until the PR number is known, so the number is any non-space run.
 */
const REASON_KINDS: [RegExp, string][] = [
  [/^BASE IS NOT main/, "BASE_NOT_MAIN"],
  [/^NO CHECK RUNS EXIST/, "NO_RUNS"],
  [/^REQUIRED CONTEXT NEVER RAN/, "MISSING_REQUIRED_CONTEXT"],
  [/^STILL RUNNING/, "STILL_RUNNING"],
  [/^FAILING/, "FAILING"],
  [/^THIS HEAD DOES NOT CONTAIN main's TIP/, "ANCESTRY"],
  [/^EVERY RUN PREDATES THE CURRENT main/, "STALE"],
  [/^WOULD CLOSE #/, "CLAIMED_BY_ANOTHER_SESSION"],
  [/^GITHUB'S HEAD IS NOT THE BRANCH TIP/, "HEAD_MISMATCH"],
  [/^APPROVAL DOES NOT COVER THE HEAD/, "APPROVAL_NOT_COVERING_HEAD"],
  [/^TESTS-FIRST: #\S+ changes /, "TESTS_FIRST_TESTS_MOVED"],
  [/^TESTS-FIRST: the FIRST commit of /, "TESTS_FIRST_NOT_IN_FIRST_COMMIT"],
];

/**
 * @param reason the refusal's message, as the guard wrote it
 */
export function reasonKind(reason: string): string {
  const hit = REASON_KINDS.find(([pattern]) => pattern.test(reason));
  return hit ? hit[1] : "UNCLASSIFIED";
}
