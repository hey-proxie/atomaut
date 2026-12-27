/**
 * The `pr-checks-failing` order: one order for a red pull request nobody is answering, its prompt, the key a re-fail at the same head adds to,
 * and the holds and waits that answer a red instead.
 */

/**
 * agent-org#1185: the machinery flag behind which a re-fail at the same head is its own order. Its switch is `machinery:flag`; `decide` reads it (`sameHeadRefailFlagOn`, in
 * `tick.ts`) and passes the reading in, so this file stays pure of the state directory. OFF is the key every red head has had.
 */
export const SAME_HEAD_REFAIL_FLAG = "checks.sameHeadRefail";
