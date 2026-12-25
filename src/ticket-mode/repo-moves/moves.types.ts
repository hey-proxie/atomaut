import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The moves of a queue: an old `owner/name`, lower-cased, to the `owner/name` GitHub gives it now. */
export type RepositoryMoves = NonNullable<Queue["repoMoves"]>;

/** One standing move: the old `owner/name` and the `owner/name` it moved to, both lower-cased. */
export type Link = readonly [source: string, target: string];
