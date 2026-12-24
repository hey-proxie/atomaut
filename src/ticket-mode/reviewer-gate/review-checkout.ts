/**
 * Where a reviewer's checkout is made and what names its private refs, for the sync and the async forms of the steps that make and remove it (HEY-91).
 *
 * @module
 */

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { LinkResult } from "./review-links.ts";
import { recordRemoval } from "../../worktree/worktree-removal-log.ts";
import { reviewerInstance } from "../../review/review-attribution.ts";
import { codeRepositoryOf } from "./repository-scopes.ts";
import { REPO } from "../../project/project-identity.ts";
import { cloneOfKey } from "../../project/clone-of-key.ts";

/** The project checkout the tick serves (`HOME_CHECKOUT`), where every review tree's git metadata lives (a linked worktree keeps it there). */
export const REPO_ROOT = HOME_CHECKOUT;

/**
 * The private ref pull request `pr`'s head is fetched into. NOT `FETCH_HEAD`: that file is shared by every session
 * that fetches in this checkout, and another fetch between ours and the read would hand the reviewer some other
 * pull request's commit.
 * ANOTHER REPOSITORY'S pull request 7 is a different ref, so removing one instance's never deletes the other's.
 *
 * @param pr the number of the pull request
 * @param key the repository's key, or empty for the project's own repository
 */
export const reviewRef = (pr: number, key: string = "") => (key === "" ? `refs/review/pr-${pr}` : `refs/review/${key}/pr-${pr}`);

/**
 * The private ref pull request `pr`'s BASE BRANCH is fetched into, in the repository of `key`, beside its head's {@link reviewRef} (A11-375): the tick works out the pull request's own diff against it, from a fetch made at that
 * moment. Not `origin/<base>`: that is whatever the clone last fetched, which can be days old, and a reviewer's sandbox cannot fetch it fresh. Not `FETCH_HEAD`, for `reviewRef`'s reason.
 */
export const reviewBaseRef = (pr: number, key: string = "") => `${reviewRef(pr, key)}-base`;

/** Every private ref the review of pull request `pr` in the repository of `key` keeps: its head's, then its base's (A11-375). A removal drops each. */
export const reviewRefsOf = (pr: number, key: string = ""): string[] => [reviewRef(pr, key), reviewBaseRef(pr, key)];

/** `record` is #2827's removal log, a seam so a test can read the line or refuse it */
export type CheckoutDeps = {git?: (cmd: string, args: string[], opts?: object) => string, exists?: (path: string) => boolean, root?: string, repoRoot?: string, link?: (args: {path: string, repoRoot: string}) => LinkResult, record?: typeof recordRemoval};

/**
 * Where `session`'s tree is fetched from and into, without the dependency step (`reviewer-start-async.ts` brings its own): `baseRef` is where its base branch is fetched into.
 *
 * @param session the reviewer's session, whose tree this locates
 * @param given the repository root to use, or undefined to find the one the session's review tree is made in
 */
export function reviewTreeLocation(session: string, given: string | undefined): { repoRoot: string; ref: (pr: number) => string; baseRef: (pr: number) => string; } | { refusal: string; } {
  const where = given === undefined ? reviewRepoRootOf(session) : { repoRoot: given };
  if ("refusal" in where) return where;
  const key = reviewerInstance(session)?.key ?? "";
  return { repoRoot: where.repoRoot, ref: (pr) => reviewRef(pr, key), baseRef: (pr) => reviewBaseRef(pr, key) };
}

/**
 * The repository root a review tree of `session` is made in and fetched from: the tick's own checkout for the primary's instance,
 * the declared clone for a keyed one whose key the project declares AND the host gives a clone, and a refusal otherwise. THE KEY
 * MUST BE DECLARED TOO: a clone the host names for a repository the project does not declare is a clone the gate never reads.
 */
export function reviewRepoRootOf(session: string): { repoRoot: string; } | { refusal: string; } {
  const instance = reviewerInstance(session);
  if (instance === null || instance.key === "") return { repoRoot: REPO_ROOT };
  const declared = codeRepositoryOf(instance.key);
  const cloned = reviewCloneOf(instance.key);
  if (declared === null || "refusal" in cloned) {
    const why = declared === null ? `the project declares no code repository for key \`${instance.key}\`` : String((cloned as any).refusal);
    return noReviewCheckoutFor(session, instance.key, why);
  }
  return { repoRoot: cloned.clone };
}

function noReviewCheckoutFor(session: string, key: string, why: string): { refusal: string; } {
  return { refusal: `no review checkout for "${session}": ${why}. The tick's checkout serves repository \`${REPO}\` only, and where `
    + `\`${key}\`'s clone lives is a host path (ADR 0040, decision 3 -- child 3f); nothing is fetched and the order is not sent, `
    + "because a tree of the WRONG repository's pull request would be reviewed as this one" };
}

/**
 * Where a declared key's clone lives, from `host.json`'s `clones`, or why it cannot be said. A clone is never defaulted
 * to the primary's checkout, whose `origin` would put the wrong repository's pull request in front of a reviewer.
 *
 * @param key the repository key a clone is wanted for
 * @param from the source the clones are read from, passed on to {@link cloneOfKey}
 */
export function reviewCloneOf(key: string, from?: Parameters<typeof cloneOfKey>[1]): { clone: string; } | { refusal: string; } {
  return cloneOfKey(key, from);
}
