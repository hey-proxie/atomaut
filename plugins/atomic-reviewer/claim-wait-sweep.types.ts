import type { HostView } from "../../src/ticket-mode/host-pressure/admission.types.ts";

/** The options of a slow-claim pool: the host view it shows, when one is given. */
export type SlowPoolOptions = { hostView?: () => HostView };

/** One status written to the fake code host: the head it is on and what it says. */
export type StatusWrite = { sha: string; description: string };

/** The condition a loop of turns waits for. */
export type UntilCondition = () => boolean;

/** Puts back the stderr a log capture replaced. */
export type RestoreLog = () => void;
