import type { HerdrCommandRunner, LabelledAgent } from "../../index.types.ts";

/** A line of the recorded absence log, as a record of named fields. */
export type Line = Record<string, unknown>;
/** The registry of spawn times and absence counts, keyed by the reviewer's label. */
export type Registry = Record<string, { spawnedAt: number; absentTicks?: number; absentNoted?: string }>;
/** The options of a run of passes: how many, the agents each sees, the registry it starts from, and the herdr runner. */
export type PassesOptions = { ticks: number; agents: LabelledAgent[]; start: Registry; run?: HerdrCommandRunner };
/** What one pass records into: the absence lines, the warnings, the keys cleared, and the herdr runner. */
export type PassSeams = { lines: Line[]; warns: string[]; cleared: string[][]; run?: HerdrCommandRunner };
/** A reading that may name the reason a reviewer spawn was refused. */
export type OptionalRefusal = { refusal?: string };
/** The options of the fake herdr: whether closing a workspace fails. */
export type HerdrOptions = { closeFails?: boolean };
/** A body of a test, run in a folder it is given. */
export type DirectoryBody = (directory: string) => void;

