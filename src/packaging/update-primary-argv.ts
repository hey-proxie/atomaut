/**
 * Every git command `updatePrimary` runs, in order, when the shared `main` is already at the target and
 * HEAD did not move.
 *
 * The second entry is the HEAD read taken BEFORE the checkout: it is what the lockfile question is
 * asked against. Under a stub that answers every `rev-parse` with the same sha, HEAD did not move, so no
 * `diff` follows; the moved-HEAD paths add it and are driven in `update-primary.test.ts`.
 *
 * The last entry is `moveLocalMain` asking where `refs/heads/main` is. Under a stub that answers every
 * `rev-parse` with the same sha it stops there, because the branch needs no move; the BEHIND and DIVERGED
 * paths add `merge-base` and `update-ref` after it and are driven in `update-primary.test.ts`.
 *
 * It is written out by hand rather than read from `update-primary.ts`, because a list read from its source
 * would only show that the code equals itself. A human changes it on purpose.
 */
export const UPDATE_PRIMARY_ARGV: readonly (readonly string[])[] = Object.freeze([
  Object.freeze(["fetch", "origin"]),
  Object.freeze(["rev-parse", "HEAD"]),
  Object.freeze(["checkout", "--detach", "origin/main", "--quiet"]),
  Object.freeze(["rev-parse", "HEAD"]),
  Object.freeze(["rev-parse", "refs/heads/main"]),
]);

/** The verbs alone, for the test whose subject is the ORDER rather than the flags. */
export const UPDATE_PRIMARY_VERBS = Object.freeze(UPDATE_PRIMARY_ARGV.map((argv) => argv[0]));
