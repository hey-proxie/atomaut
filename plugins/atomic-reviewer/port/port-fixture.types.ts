import type { CodeHost } from "../../../src/plugins/contracts/code-host.ts";
import type { Seams } from "./port-context.types.ts";

/** What a test names of the board and the port's seams, as `atomicReviewerPort` took them before the plugin: `heads`, `clones` and `instance` are the board's. */
export type PortOptions = Seams & Readonly<{ session: string; run: (arguments_: string[]) => string; codeHost: CodeHost; heads?: Map<string, string>; clones?: Record<string, string>; instance: string; originOf?: (path: string) => string | undefined }>;

/** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */
export type Status = { id: number; context: string; created_at: string; description: string };

/** The fields of a review a test gives: who wrote it, its state, the commit it is on and when it was submitted, in milliseconds. */
export type ReviewInput = { login: string; state: string; commit: string; ms: number };

/** A check run's conclusion, as the held pull request reads it: `SUCCESS` when the check passed. */
export type CheckConclusion = { conclusion: string | null };

/** The options of a starting port: its reviews, its head's statuses and the red checks that are not required. */
export type StartingPortOptions = { reviews?: unknown[]; statuses?: Status[]; unrequiredRed?: string[] };

/** The token mint a test gives a verdict port: it answers a token for the checkout's path, or null. */
export type TokenMint = (path: string) => Promise<string | null>;

/** A verdict checkout a test makes: its folder and the file in it. */
export type VerdictTree = { tree: string; file: string };

/** A review as the fake GitHub holds it, read from a test's review input. */
export type Reviewed = { author: { login: string }; state: string; commit: { oid: string }; submittedAt: string; body?: string };

/**
 * GitHub as the reviewer's tests see it: the pull request `pr` describes, held by the code host (the fake) for every read of a pull request, and its head's commit statuses, which its claim
 * operations read and write (a write adds one written now, so a claim written through one port is read back through another). `head` is its commit, `base` the branch it merges into (`baseRefName`), `reviews` its reviews as GitHub lists them, `outside` whether its author is outside the org, `checks` its checks (green by default), `state` its
 * state (open by default), `statuses` its head's commit statuses. A test moves the pull request by changing `pr`: each read holds it as it is then.
 */
export type HeldPull = { head: string; reviews?: unknown[]; outside?: boolean; checks?: unknown[]; state?: string; statuses?: Status[]; unrequiredRed?: string[]; base?: string };
