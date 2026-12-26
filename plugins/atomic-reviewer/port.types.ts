import type { ReviewBrief, ReviewerRef, StartHow } from "../../src/plugins/contracts/reviewer.types.ts";
import type { Context, QueuedWork, SeatWork } from "./port/port-context.types.ts";

/** What one start of a reviewer is given: the port's context, the pull request and head, what the reviewer is told and how it starts. */
export type StartOnceOptions = { context: Context; ref: ReviewerRef; brief: ReviewBrief | undefined; how?: StartHow };

/** What a seat is held for while a call of the port runs: the port's context, the seat's label, what holds it and the work itself. */
export type HoldingSeatOptions<T> = { context: Context; label: string; doing: SeatWork; work: QueuedWork<T> };

/** Asks the reason the gate does not load on this host, or null when it loads. */
export type GateRefusal = () => string | null;

/** Whether the gate loads, and what a call of the port answers when it does not. */
export type LoadGate = Readonly<{ loads: () => boolean; refused: (pr: string) => string }>;

/** A reviewer a test's port spawned: the order it was spawned by and the folder it runs in. */
export type SpawnedRecord = { order: unknown; cwd: unknown };
