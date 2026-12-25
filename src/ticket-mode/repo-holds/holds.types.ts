import type { RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";

/** Why a `push` hold has settled: the ticket that set it is Done (`done`), or a pull request of it merged (`merged`); undefined while neither is known. PURE. */
export type SettledBy = "done" | "merged";

/** A repository a queued run cannot run in, with the hold's sentence about it. */
export type RepositoryReason = Readonly<{ repo: string; reason: string }>;

/** A repository a run works in that is held, with its hold. */
export type HeldRepository = Readonly<{ repo: string; hold: RepositoryHold }>;
