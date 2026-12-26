import type { HelperClient } from "../helper-link/helper-client.ts";
import type { Processes, Sleep } from "../seams.types.ts";

/** The voice helper a capture records from: its microphone, and, when it can, what it says of its grant and its input. */
export type CaptureHelper = Pick<HelperClient, "capture"> & Partial<Pick<HelperClient, "running">>;

/** What a capture of the microphone runs with: its device, its processes and sleep, what it logs, and what it is told. */
export type Capture = Readonly<{
  device: string; processes: Processes; sleep: Sleep; log: (line: string) => void; signal?: AbortSignal;
  /** The program macOS gives the microphone to, as the log names it when the microphone gives silence. */
  binary?: string;
  /** The voice helper that records instead of ffmpeg, when the project's `capture` is `"helper"`. */
  helper?: CaptureHelper;
  /** Told when the microphone turns to digital silence, and when it hears again after that or for the first time. */
  onSilence?: () => void;
  onHearing?: () => void;
  /** How long the helper may send nothing before its stream is asked for again: {@link HELPER_STALL_MS} unless a test says otherwise. */
  stallMs?: number;
}>;

/** How a run of ffmpeg ended: in words, and whether it was ended for digital silence. */
export type Ended = Readonly<{ text: string; silent: boolean }>;

/** One run of whatever records: its chunks of PCM, how it ended once they stop, and the release that ends it. */
export type Recorder = Readonly<{ chunks: AsyncIterable<Buffer>; ending: () => Promise<string>; release: () => void }>;

/** The signal that ends a helper's recording, and how long the helper may send nothing before it is taken to have stalled. */
export type HelperRecordLimits = Readonly<{ signal: AbortSignal | undefined; stallMs: number }>;

/** Told when the helper has stalled, which ends its stream under the reader. */
export type StallHandler = () => void;

/** Told why a helper's recording ended, in words. */
export type EndReporter = (why: string) => void;

/** Answers the last line a child process has written to its error output. */
export type LastLineReader = () => string;

/** The options of a test capture: the programs missing from the PATH, and what it is given on top of its defaults. */
export type CaptureOptions = Readonly<{ missing?: string[]; extra?: Partial<Capture> }>;

/** The options of a test capture that watches what the microphone does: the program it runs, and what it is given on top of its defaults. */
export type WatchedOptions = Readonly<{ binary?: string; extra?: Partial<Capture> }>;

/** Anything with a length, such as the list of runs a test has started. */
export type WithLength = { length: number };
