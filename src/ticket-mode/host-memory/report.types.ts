import type { Sample } from "../host-pressure/sample.types.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import type { PressureState } from "../host-pressure/state.types.ts";

/** What the report reads and writes: the sample (none when absent), the watchdog's record, which the marker lies beside, and its log. */
export type PressureReport = Readonly<{ sample?: () => Promise<Sample>; recordPath: string; log: (line: string) => void }>;

/** What a pressed host is said with: its sample, and the state that says it is under pressure. */
export type PressedCall = Readonly<{ sample: HostSample; state: PressureState }>;

/** Writes one line of the watchdog's log. */
export type LogLine = (line: string) => void;

/** Writes the marker that the host was under pressure. */
export type MarkWrite = () => void;
