import type { UnqueuedPull, UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.types.ts";

/** What `GET /api/pulls/unqueued` answers: every repository of the board, each with the approved pull requests the queue will not or cannot take, or unread. */
export type UnqueuedRead = Readonly<{ repositories: readonly ToldRepository[] }>;

/** A listed pull request, with what the board says of its removal when GitHub could not start the jobs (HEY-545). */
export type ToldPull = UnqueuedPull & Readonly<{ unstarted?: string }>;

/** One repository of the answer. */
export type ToldRepository = Omit<UnqueuedRepository, "pulls"> & Readonly<{ pulls: readonly ToldPull[] | null }>;

/** The answer of `GET /api/pulls/unqueued` as a test reads it: each repository with its pull requests and what the queue last did to them. */
export type UnqueuedReadAnswer = { repositories: { pulls: UnqueuedPull[] }[] };
