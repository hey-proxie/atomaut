import type { ChildProcess } from "node:child_process";

import type { TextWriter } from "./index.types.ts";
import type { requiredTools } from "./suite-slots-program.ts";

/** What a config passes; everything but `label` is for a test. */
export interface HoldRequest {
  label: string; env?: Record<string, string | undefined>; dir?: string; platform?: NodeJS.Platform; write?: TextWriter; pollMs?: number; maxHoldMs?: number; idleMs?: number; graceMs?: number;
  /** The command line that says whether this run is of a few named test files; this process's own by default. */
  argv?: readonly string[];
  /** Ends the wait for a slot: the take rejects, and no slot is taken later. */
  signal?: AbortSignal;
}

/** A {@link HoldRequest} with its defaults filled in, for a run that does take a slot. */
export type Hold = Required<Pick<HoldRequest, "label" | "env" | "write" | "pollMs" | "maxHoldMs" | "idleMs" | "graceMs">> & Pick<HoldRequest, "signal"> & { slotDir: string; tools: ReturnType<typeof requiredTools> };

/** Gives the slot up, so that this process can live on without it. It does nothing where none was taken. */
export type SlotRelease = () => Promise<void>;

/** A slot just taken: its number and the process that holds its lock. */
export type FreeSlot = { index: number; holder: ChildProcess };

/** What {@link runLow} runs; `env` and `platform` are for a test. */
export interface LowRun { command: string; args: string[]; env?: Record<string, string | undefined>; platform?: NodeJS.Platform }

/** The folder of the slots that a report reads, and the hours it covers. */
export type SlotReportOptions = { dir: string; hours: number };
