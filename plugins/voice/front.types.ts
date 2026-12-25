import type { LogSink } from "./index.types.ts";
import type { Processes } from "./seams.types.ts";

/** What the front says for a message: the sentence to say, and whether the liaison is needed for it. */
export type FrontAnswer = Readonly<{ say: string; pass: boolean }>;

/** What the front is given: the `claude` process and the folder it runs in, where its log goes and how it waits. */
export type FrontPorts = Readonly<{
  processes: Processes;
  /** The `claude` program, or null when it is not on this machine: then there is no front. */
  claude: string | null;
  /** A folder of the front's own, outside every project, so no project setting or hook applies. */
  folder: string;
  log: LogSink;
  /** Waits `ms`, as a promise that resolves. */
  wait: (ms: number) => Promise<void>;
}>;

/** Hands the text of a front's answer on, or null when it gave none. */
export type Pending = (text: string | null) => void;

/** One line of a `claude` stream-json event: its type, and the message it carries. */
export type StreamEvent = { type?: string; message?: { content?: unknown } };

/** A block of an assistant message: its type, and its text when it is a text block. */
export type ContentBlock = { type?: string; text?: string };
