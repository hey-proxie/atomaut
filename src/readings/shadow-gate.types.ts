import type { realpathSync } from "node:fs";

/** The shape `work-gate.ts`'s `decide()` returns. */
export type Order = { causeKey: string, session?: string, cause?: string, subject?: string, discriminator?: string, prompt?: string };
/** A live or candidate gate: the same reads the tick took, plus the (copy) state directory it may read its own local state from. */
export type GateFunction = (reads: unknown, stateDirectory: string) => Order[];
/** One tick's number with the reads it took. */
export type TickReads = { tick: number; reads: unknown; };
/** One order that differs between the live and the candidate gate for the same tick, by its cause key. */
export type OrderDifference = { causeKey: string; live: Order | null; candidate: Order | null; };
/** The inputs of the read-only shadow run: the ticks, the two gates and the state directories. */
export type ShadowRunInput = {
  ticks: TickReads[]; liveGate: GateFunction; candidateGate: GateFunction;
  stateDir: string; liveStateDir?: string; realpath?: typeof realpathSync;
};
/** The inputs of running both gates on one tick. */
export type CompareBothGatesInput = { tick: number; reads: unknown; liveGate: GateFunction; candidateGate: GateFunction; stateDir: string; };
/** The inputs of the simulated cut-over: the ticks, the cut and the two gates. */
export type SimulateCutoverInput = {
  ticks: TickReads[]; cutAtTick: number; oldGate: GateFunction; newGate: GateFunction;
  stateDir: string; liveStateDir?: string; realpath?: typeof realpathSync;
};
/** The inputs of answering each tick of a simulated cut-over. */
export type AnswerEachTickInput = { ticks: TickReads[]; cutAtTick: number; oldGate: GateFunction; newGate: GateFunction; stateDir: string; };
/** The options of refusing a state directory that is the live one: the live directory and the path resolver. */
export type RefuseLiveStateDirectoryOptions = { liveStateDir?: string; realpath?: typeof realpathSync; };
