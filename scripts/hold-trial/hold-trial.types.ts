import type { Queue } from "../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";

export type Callable = (...given: unknown[]) => unknown;
export type Patchable = Record<string, unknown>;
export type TurnCost = { ms: number; calls: number };
export type Site = { worstMs: number; worstCalls: number; totalMs: number; calls: number };
export type Report = { longestMs: number; holdsOverSecond: number; sites: Record<string, Site> };
export type Trial = { tree: string; work: string; seconds: number };
export type Paths = { arm: string; report: string };
export type Kept = { text: string };
export type SizedQueue = Readonly<{ queue: Queue; save: (path: string, queue: Queue) => void }>;
export type Recorder = { turn: Map<string, TurnCost> | null; depth: number; isArmed: boolean; last: number };
export type Run = () => unknown;
