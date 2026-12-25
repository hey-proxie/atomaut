import type { LinkResult } from "./review-links.ts";
import type { recordRemoval } from "../../worktree/worktree-removal-log.ts";
/** `record` is #2827's removal log, a seam so a test can read the line or refuse it */
export type CheckoutDependencies = {git?: (command: string, arguments_: string[], options?: object) => string, exists?: (path: string) => boolean, root?: string, repoRoot?: string, link?: (arguments_: {path: string, repoRoot: string}) => LinkResult, record?: typeof recordRemoval};

/** A refusal: the words that say why a review checkout cannot be made. */
export type ReviewRefusal = { refusal: string };

/** Where a session's review is: the root of its repository, and how to name the refs of a pull request's head and base. */
export type ReviewTreeLocation = { repoRoot: string; ref: (pr: number) => string; baseRef: (pr: number) => string };

/** The root of a session's repository, or the refusal that it has none. */
export type ReviewRepositoryRootAnswer = { repoRoot: string } | ReviewRefusal;

/** The clone of a session's repository, or the refusal that it has none. */
export type ReviewCloneAnswer = { clone: string } | ReviewRefusal;
