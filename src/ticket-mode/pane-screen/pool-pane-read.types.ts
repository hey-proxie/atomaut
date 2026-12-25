import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

import { type Phase } from "../queue/queue-entries-and-outcomes.ts";

/** The tail of a pane: its key, phase and text. */
export type PaneTail = Readonly<{ key: string; phase: Phase; workspace: string | null; pane: string | null; text: string | null; why?: string }>;

/** Answers a herdr call with its output. */
export type HerdrAnswer = (commandArguments: string[]) => Promise<string>;

/** What reading a run's pane is made from: its pool context, key, entry and line count. */
export type PaneReadRequest = { ctx: PoolContext; key: string; entry: Entry; lines: number };
