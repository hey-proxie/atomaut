import type { SessionOption } from "../../agents/herdr-agents.types.ts";
import type { OrderClock } from "./order-clock.types.ts";

/** Runs a herdr command with its arguments, and gives what it printed. */
export type HerdrRun = (commandArguments: string[]) => string;

/** Blocks for `ms` milliseconds. */
export type Sleeper = (ms: number) => void;

/** The options of {@link prepareContext}: the settle, the transcript root, the roster, the clock, and the herdr session. */
export type PrepareContextOptions = { sleep?: Sleeper; contextRoot?: string; sessions?: string | URL; clock?: OrderClock; } & SessionOption;

/** What was done to a seat's window before its order: the action, the refusal of the command that did it, and why a state file kept a clear from being chosen. */
export type ContextPreparation = { action: string; refusal: string | null; stateRefusal?: string; };

/** A command to submit to a seat, and how the settle after it waits. */
export type SettleOptions = { command: string; sleep: Sleeper; session?: string };

/** What submitting a settled command needs: the herdr run, the seat's label, the command and the settle. */
export type SettleRun = { run: HerdrRun; label: string; command: string; sleep: Sleeper; session: string; };
