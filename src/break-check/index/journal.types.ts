/** The shapes of `journal.ts`. */
import type { Fault, Outcome, Tried } from "../index.types.ts";

/** What identifies the trial whose settled faults a later run may keep. */
export type JournalParts = Readonly<{
  root: string;
  tree: string;
  folder: string;
  command: readonly string[] | null;
  selector: string | null;
  reportName: string | null;
  links: readonly string[];
  memoryBytes: number;
}>;

export type Journal = Readonly<{
  /** The kept outcome of `fault`, or undefined. */
  outcomeOf: (fault: Fault) => Outcome | undefined;
  /** Keep what `tried` came to, when a later run may take it over. */
  keep: (tried: Tried) => void;
}>;

/** One line of a journal. */
export type JournalLine = Readonly<{ fault: string; outcome: Outcome }>;

/** How a journal is opened: `isFresh` removes what it held. */
export type Opening = Readonly<{ isFresh: boolean }>;

export type Append = (line: string) => void;
