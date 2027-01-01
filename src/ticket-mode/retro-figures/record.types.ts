/** One line of `retro-events.jsonl` (HEY-440): what the board keeps of a ticket's run for `retro`, past the life of its run log. */
export type RetroEvent = Readonly<{
  at: number;
  ticket: string;
  repos: readonly string[];
  kind: "queued" | "requeued" | "started" | "planned" | "round" | "wake" | "resumed" | "pr-opened" | "merged" | "finished" | "command-stopped" | "disk-search" | "held-prompt" | "wait" | "files-wait";
  /** Why a `requeued` ticket was queued again (HEY-636): a person's `retry` after a merge reopens it, a next plan step does not. Absent on lines written before. */
  why?: string;
  /** Set on a `wake` whose prompt herdr refused: it ended no wait. */
  refused?: true;
  /** The pull request of `pr-opened` and `merged`. */
  url?: string;
  /** What a `wait` the worker declared is on. */
  on?: "job" | "ticket";
  /** The ticket whose files a `files-wait` waits on, and the paths the two share; `at` is when that wait began. */
  holder?: string;
  paths?: readonly string[];
}>;

/** The record as read: when the board began to keep it (null when it has not), and its events. */
export type RetroRecord = Readonly<{ begun: number | null; events: readonly RetroEvent[] }>;

/** A line of the file: an event, or the first one, which says when the board began to keep it. */
export type RetroLine = RetroEvent | Readonly<{ kind: "begun"; at: number }>;

/** What a pool holds of the record between passes. `atDialog` holds the tickets already noted as standing at a dialog; null before the first pass. */
export type Held = { keys: Set<string>; begun: number | null; oldest: number; atDialog: Set<string> | null; readonly lastDialog: ReadonlyMap<string, number> };

/** What is done with the record of a pool. */
export type HeldAct = (held: Held) => void;

/** The lines a pass would add, and its time. */
export type Seen = Readonly<{ events: readonly RetroEvent[]; now: number }>;
