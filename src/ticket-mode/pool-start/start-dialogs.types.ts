import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A start dialog Claude Code raises on a new run's folder: its heading, and whether it is about the run's own folder. */
export type StartDialog = Readonly<{ heading: string; ownFolder: boolean }>;

/** A start dialog being answered: the pool, the run's place, and the runs whose dialog is being answered by the pool. */
export type DialogAnswer = Readonly<{ ctx: PoolContext; place: RunPlace; answering: Set<string> }>;

/** The screen the agent shows, read where the answer goes: the target it is read from, and the text of the screen. */
export type ShownScreen = Readonly<{ target: string; screen: string }>;

/** One answer sent to a start dialog: the pool, the run's name, the target it is sent to, and how many answers the run has had. */
export type AnswerSend = Readonly<{ ctx: PoolContext; name: string; target: string; count: number }>;
