/** One line of `retro-events.jsonl` (HEY-440): what the board keeps of a ticket's run for `retro`, past the life of its run log. */
export type RetroEvent = Readonly<{
  at: number;
  ticket: string;
  repos: readonly string[];
  kind: "queued" | "requeued" | "started" | "planned" | "round" | "wake" | "resumed" | "pr-opened" | "merged" | "finished" | "command-stopped" | "disk-search" | "held-prompt" | "wait" | "files-wait" | "needs-you" | "answered" | "auto-answered" | "pane-input";
  /** Who did it (HEY-636): `person` on a `round` their word queued, `board` on what the board did itself, its operator run included. */
  by?: "person" | "board";
  /** On a `needs-you` card that names an item of the escalation list: a keyed hash of its words, never the words. */
  fingerprint?: string;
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
export type RetroRecord = Readonly<{
  begun: number | null; events: readonly RetroEvent[];
  /** When the board began to keep what a person did (HEY-636); absent before. */
  personSince?: number;
}>;

/** What a copied line is marked with. */
export type LineMarks = Pick<RetroEvent, "url" | "refused" | "why" | "by" | "fingerprint">;

/** The fingerprint of a card's words, or nothing. */
export type Fingerprint = (reason: string) => string | undefined;

/** A line of the file: an event, or one that says when the board began to keep the record, and with `person` what a person did (HEY-636). */
export type RetroLine = RetroEvent | Readonly<{ kind: "begun"; at: number; person?: true }>;

/** What a pool holds of the record between passes. `atDialog` holds the tickets already noted as standing at a dialog; null before the first pass. */
export type Held = { keys: Set<string>; begun: number | null; oldest: number; atDialog: Set<string> | null; isPersonMarked: boolean; fingerprint: Fingerprint | null; readonly lastDialog: ReadonlyMap<string, number> };

/** What is done with the record of a pool. */
export type HeldAct = (held: Held) => void;

/** The lines a pass would add, and its time. */
export type Seen = Readonly<{ events: readonly RetroEvent[]; now: number }>;
