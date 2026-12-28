import type { ChangeHint } from "./hint.types.ts";
import type { SourceBook } from "./source-book.types.ts";
import type { Schedule } from "./start.types.ts";

export type WebhookSourceDependencies = Readonly<{
  queuePath: string;
  cursorPath: string;
  now: () => number;
  log: (line: string) => void;
  /** Runs `run` every `ms`, and returns what stops it. */
  schedule: Schedule;
  /** Where each repository's source is kept: it is told of the receiver and the deliveries, and says which repository's deliveries are passed over. */
  book?: SourceBook;
}>;

export type Report = (hints: readonly ChangeHint[]) => void;

/** What one source remembers between looks: the delivery ids hinted, and whether the receiver is down and a look is under way, each a flag that is in the set or not. */
export type Memory = Readonly<{ seen: Set<string>; state: Set<"down" | "looking"> }>;

/** A source that can look at the queue on demand. */
export type Looker = Readonly<{ look(report: Report): Promise<void> }>;
