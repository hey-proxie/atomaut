/** The types of a check a host's own board runs for another ticket (HEY-580). Types only. */
import type { Json } from "../board-routes/local-http.types.ts";
import type { Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";

/** How a `check_here` result reads. */
export type HereVerdict = "passed" | "failed" | "not run";

/** What the run itself ends on: its verdict, one line of why, and each command it ran for the check, exactly as it ran it. */
export type HereOutcome = Readonly<{ kind: "passed" | "failed" | "not-run"; reason: string; commands: readonly string[] }>;

/** The result of a call, made once and kept, so every reader shows the same text. */
export type HereResult = Readonly<{ verdict: HereVerdict; text: string; endedAt: number }>;

/** One call of `check_here`: the run's id, the check's text, the ticket that asks (a label here), and the result once there is one. */
export type HereCall = Readonly<{ id: string; check: string; from: string; minutes: number; askedAt: number; result?: HereResult }>;

/** The file the calls are kept in. */
export type HereFile = Readonly<{ calls: readonly HereCall[] }>;

/** A change of the calls file: it is given the file as it is and returns it as it should be. */
export type HereChange = (file: HereFile) => HereFile;

/** One Bash call of the run, as its own transcript holds it. */
export type BashCall = Readonly<{
  command: string;
  /** When the call was made, in ms. */
  at: number;
  /** The time from the call to its result, in ms; absent when it has none. */
  ms?: number;
  /** Why the command did not run, or absent when it ran. */
  refused?: string;
  /** What the command printed, without the lines Claude Code adds. */
  output: string;
  /** The exit code of a command that ended with another than 0. */
  exit?: number;
}>;

/** Reads the whole output Claude Code kept in a file of its own, or null when it cannot. */
export type FullOutput = (path: string) => string | null;

/** What the verdict is judged from. `outcome` is null when the run ended without one, `calls` is null when its transcript cannot be read. */
export type Judged = Readonly<{ outcome: HereOutcome | null; calls: readonly BashCall[] | null; boardReason: string; runDirectory: string }>;

/** The verdict, why, and the commands the text shows. */
export type Judgement = Readonly<{ verdict: HereVerdict; reason: string; shown: readonly BashCall[] }>;

/** What the result text is made of. */
export type ResultFacts = Judgement & Readonly<{ from: string; host: string; release: string; runKey: string; startedAt: number | undefined; endedAt: number }>;

/** One command's block of the result text, before it is cut to its room. */
export type Block = Readonly<{ header: string; body: string; left: number }>;

/** What the routes of `check_here` need of the board. */
export type HereBoard = Readonly<{ settings: Readonly<{ stateDir: string }>; store: Readonly<{ get: () => Queue; set: (queue: Queue) => void }>; now: () => number; wake: () => void }>;

/** A request to the routes of `check_here`. */
export type HereRequest = Readonly<{ method: string; path: string; body: Json }>;

/** What a start asks for, checked. */
export type Asked = Readonly<{ check: string; from: string; minutes: number }>;

/** How a result that is not a structured one reads: its `text`, and whether Claude Code marked it an error. */
export type TextResult = Readonly<{ text: string; isError: unknown }>;

/** What cuts a part of a text back to whole lines. */
export type Trim = (part: string) => string;

/** A line of a transcript, parsed. */
export type TranscriptEntry = Readonly<Record<string, unknown>>;

/** One block of one transcript entry, and what reads a large output. */
export type ReadBlock = Readonly<{ entry: TranscriptEntry; block: TranscriptEntry; fullOutput: FullOutput }>;

/** How a run ended: on the outcome it wrote, or on none, for the board's reason. */
export type Ending = Readonly<{ run: WriterRun | undefined; outcome: HereOutcome | null; boardReason: string }>;

/** A text without the lines that look like a key or a token, and how many those were. */
export type Redacted = Readonly<{ text: string; left: number }>;

/** A piece of work on the calls file, done in its turn. */
export type Work<Answer> = () => Promise<Answer>;
