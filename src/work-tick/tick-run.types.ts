/**
 * The state one tick carries from its start to its finish: where it records, its meter, and the wakes it counted.
 */
import type { SpawnSyncReturns } from "node:child_process";
import type { readAgents } from "../agents/herdr-agents.ts";
import type { createMeter } from "./tick-meter.ts";

/** The command the wake is run with: the node binary, and its arguments. */
export type WakeCommand = { node: string; args: string[] };

/** When one tick started, and the process that ran it. */
export type StartMark = { at: number; pid: number };

/**
 * What a tick asks of the outside: the programs it starts, the roster it reads and the way it ends. `work-tick.ts` gives the real ones; a test gives answers.
 */
export type TickHands = {
  versionLine: () => string;
  seats: () => string[];
  chairmanPath: () => string[];
  snapshot: () => string;
  gate: (gateSpansPath: string) => SpawnSyncReturns<string>;
  agents: () => ReturnType<typeof readAgents>;
  tidy: (roster: NonNullable<ReturnType<typeof readAgents>>, ledgerPath: string, meter: ReturnType<typeof createMeter>) => void;
  wake: (command: WakeCommand, input: string) => SpawnSyncReturns<string>;
  atExit: (act: () => void) => void;
  exit: (code: number) => never;
};

/**
 * What one tick carries from its start to `finish`: where it records, the meter, how many wakes `wake` reported, and how to run `wake` for the two reports a tick makes about itself (`work-tick-health.ts`).
 */
export type Run = { recordPath: string, costPath: string, censusPath: string, gateSpansPath: string, markerPath: string, start: StartMark, wakeCommand: WakeCommand, meter: ReturnType<typeof createMeter>, wakes: number, gateKilled: boolean };

/** A run with the hands its steps reach the outside through. */
export type TickRun = Run & { hands: TickHands };
