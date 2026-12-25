import type { HandOffKind } from "./index.types.ts";

/** A case seen: which, and when (ms). */
export type Sighting = Readonly<{ kind: HandOffKind; at: number }>;

/** A ticket filed: its key, and when (ms). */
export type Filed = Readonly<{ key: string; at: number }>;

/** A refusal: its words, and the time (ms) before which the board does not try again, or null when it tries again at the next sweep. */
export type Refusal = Readonly<{ words: string; retryAt: number | null }>;
