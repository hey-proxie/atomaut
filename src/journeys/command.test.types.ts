import type { JourneyResult, TestResult } from "./journeys.types.ts";

/** What the made-up machine holds: the runner's answer, the files, the checkout and what changed in it, and what was asked of it. */
export type World = {
  tests: readonly TestResult[] | null;
  failedFiles: readonly string[];
  unhandled: readonly string[];
  dirty: boolean;
  changed: readonly string[];
  files: Map<string, string>;
  ran: Array<Readonly<{ files: readonly string[]; fault: string | null }>>;
  asked: string[];
};

/** An earlier result to write: its journey's id, and what differs from a plain pass. */
export type EarlierRecord = Partial<JourneyResult> & Readonly<{ id: string }>;
