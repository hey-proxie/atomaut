import type { UnqueuedPull } from "../../contracts/code-host-unqueued.types.ts";

/** What the fake needs of a pull request it holds: its repository. */
export type UnqueuedHeldPull = Readonly<{ repository: string }>;

/** What the fake holds of the approved pull requests that are neither armed nor queued, by repository, and what a test sets. */
export type FakeUnqueued = Map<string, readonly UnqueuedPull[]>;

/** The head each merge group was built from, by `url groupCommit` (contract 5.6): a group a test seeds none for is one the host cannot say. */
export type FakeQueuedHeads = Map<string, string>;

/** The pull requests and repositories the fake holds, and where the calls to {@link unqueuedOf} are recorded. */
export type FakeUnqueuedWorld = Readonly<{ pulls: ReadonlyMap<string, UnqueuedHeldPull>; repositories: ReadonlySet<string>; calls: string[] }>;
