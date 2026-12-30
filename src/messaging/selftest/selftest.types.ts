import type { QueuePort } from "../converse.types.ts";
import type { SeatRoster } from "./send.types.ts";

/** The ports and output a self-test run is given, each optional, the real one when left out. */
export type CommandDependencies = {
  env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; out?: (line: string) => void; err?: (line: string) => void; sleep?: (ms: number) => Promise<void>;
  queue?: QueuePort;
  agents?: SeatRoster;
};

/** The options a fake queue port is built with: whether it lies, saying it queued what it did not. */
export type FakePortOptions = { lies?: boolean; };

/** A message a fake seat was typed into: its label, and the text typed. */
export type TypedLine = { label: string; text: string; };

/** A seat, known by its label. */
export type SeatLabel = { label: string; };

/** The outcome of loading the project declaration at import: the module, or the reason it could not load. */
export type QueueLoad = { module?: unknown; reason?: string; };
