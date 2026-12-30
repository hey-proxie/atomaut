/**
 * GITHUB SOMETIMES NEVER MAKES `refs/pull/<n>/head` (a11ign/control#207, 2026-12-22, HEY-262), and a checkout that knows only that reference then never starts. The head is then fetched from the pull request's branch into the same private ref,
 * and is used only when it IS the head the code host reported: a branch that has moved on has another head, which gets its own review. The branch is fetched by name and not the commit by its sha, which would still succeed after the branch
 * moved. A fork is refused before any checkout is made (`review-trust.ts`), so `origin` is the only remote asked.
 */

/** The head the code host reported for a pull request, and the branch it is on. */
export type ExpectedHead = Readonly<{ head: string; branch: string }>;

/** Runs one git call in the clone, given what follows `-C <clone>`. */
export type InClone = (arguments_: string[]) => Promise<string>;

/** What a fetch of a head works with: `run`, the clone's git, and the private `ref` the head is fetched into. */
export type Fetch = Readonly<{ run: InClone; ref: string }>;

/** A review head to fetch: the pull request, and the head and branch it was reported at, when known. */
export type ReviewHeadRequest = Readonly<{ pr: number; expected?: ExpectedHead }>;
