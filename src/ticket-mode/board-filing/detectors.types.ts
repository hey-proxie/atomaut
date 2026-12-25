import type { BoardSignalKind } from "../board-signals/store.ts";

/** One detector item the board may file: its kind and target, the repository it is about (`owner/name`, or null when its target names none), the signal's words, what acts on it, and since when (ms, or null). */
export type Candidate = Readonly<{ id: string; kind: BoardSignalKind; target: string; repository: string | null; reason: string; act: string; since: number | null }>;
