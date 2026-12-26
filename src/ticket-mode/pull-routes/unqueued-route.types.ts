import type { UnqueuedPull, UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.types.ts";

/** What `GET /api/pulls/unqueued` answers: every repository of the board, each with the approved pull requests the queue will not or cannot take, or unread. */
export type UnqueuedRead = Readonly<{ repositories: readonly UnqueuedRepository[] }>;

/** The answer of `GET /api/pulls/unqueued` as a test reads it: each repository with its pull requests and what the queue last did to them. */
export type UnqueuedReadAnswer = { repositories: { pulls: UnqueuedPull[] }[] };
