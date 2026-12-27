/** The text of a state file, `null` when there is none. */
export type KeptText = string | null;

/** A write asked and not yet on the drive. */
export interface Unlanded {
  readonly text: string;
  readonly loss: Loss;
  landed?: Promise<void>;
}

/** What a failed write of a file means to whoever waits on the writes. */
export type Loss = "refuses" | "said";

/** Drops what a caller holds as written. */
export type Forget = () => void;

/** Where a failed write is said. */
export type SayFailed = (line: string) => void;

/** What the writer holds in this process: `say` is there only while it writes off the asking thread; `last` ends with the last write asked; `failed` counts the writes that failed. */
export interface Writer {
  say: SayFailed | null;
  last: Promise<void>;
  failed: Readonly<{ count: number; error: unknown }>;
}
