import type { ErrorsAsk, ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";

/** The journal of the host called `host`. */
export type OwnJournal = Readonly<{ host: string; read: (ask: ErrorsAsk) => Promise<ErrorsRead> }>;

/** The options of `journalReader`: the host, the platform, the time one read may take, and the environment. */
export type ReaderOptions = Readonly<{ host?: string; platform?: NodeJS.Platform; readMs?: number; env?: NodeJS.ProcessEnv }>;

/** Runs one read as a turn of the board's journal reads, and refuses it when the turns are taken. */
export type AtMostAtOnce = <T>(read: () => Promise<T>) => Promise<T>;

/** The time and environment one child read is given. */
export type ChildLimits = Readonly<{ readMs: number; env: NodeJS.ProcessEnv }>;

/** How a child read ended: its exit code, and all it wrote to its output and its errors. */
export type ChildEnded = Readonly<{ code: number | null; out: string; said: string }>;

/** A read's timer: the handle that clears it, and whether it has fired and killed the child's group. */
export type LateTimer = { limit: NodeJS.Timeout; isLate: () => boolean; };

/** What `childRead` tells `answerOf`: whether the read ran past its time, and the time it was allowed, in ms. */
export type ChildAnswerLimits = { isLate: boolean; readMs: number; };

/** A place one read holds, and the way it gives the place back. */
export type Slot = { release: () => void; };

/** The source of places a read holds: `take` holds one, or refuses when none is left. */
export type SlotSource = { take: () => Slot; };
