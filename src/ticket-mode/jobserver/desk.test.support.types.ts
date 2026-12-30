import type { CommandStoppedBody } from "../host-pressure/pressure-watch/pool-stopped.types.ts";
import type { Peaks } from "../host-pressure/resource-use/peaks.types.ts";
import type { Sample } from "../host-pressure/sample.types.ts";
import type { PressureState } from "../host-pressure/state.types.ts";
import type { Desk } from "./desk.ts";
import type { Answer, Lease } from "./index.types.ts";
import type { WaitingStart } from "./waiting/waiting-starts.types.ts";

/** What the desk of a test reads, each field moved by the test itself. `dead` processes are gone. */
export type World = { sample: Sample; state: PressureState | null; runs: number; peaks: Peaks; now: number; units: Record<number, string>; services: Record<number, string>; dead: Set<number>; logged: string[]; stopped: [string, CommandStoppedBody][]; starts?: WaitingStart[]; filled?: (string | null)[]; changed?: () => void };

/** A desk made up for a test, with the world it reads, which the test moves. */
export type MadeDesk = Readonly<{ desk: Desk; world: World }>;

/** A function that gives the next lease id of a desk. */
export type NextLeaseId = () => string;

/** The answers an ask was given, and how to withdraw it. */
export type AskedDesk = Readonly<{ answers: Answer[]; withdraw: () => void }>;

/** A function that closes something after a test. */
export type CloseLater = () => unknown;

/** A test of whether something holds. */
export type HoldsTest = () => boolean;

/** A made-up desk with the elastic lease of a break check on it. */
export type MadeCheck = MadeDesk & Readonly<{ check: Lease }>;
