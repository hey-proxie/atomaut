import type { EmergencyPriorityOption } from "../../work-gate/causes/rows-offer.ts";

/** A row as these tests hand it to the gate: its number, title, labels and body. */
export type FixtureRow = { number: number; title: string; labels: { name: string }[]; body: string };

/**
 * The tracker as the gate asks it: who added each label of each row, each incident item, and what was written. `unreadable` makes every read throw. `reads` and `writes` are the code host's operations the gate called
 * (A11-160, step 6: the gate asks the code host by name, and the fake code host answers from this world); what the plugin sends to GitHub for them is asserted in `plugins/github/rows/gate-reads.test.ts`. `actors` holds, per label and row, the `labeled` actors oldest first, one per line; `items` is keyed `#889` or `owner/repo#889`.
 */
export type World = {
  actors: Record<string, Record<number, string>>;
  items: Record<string, { state: "open" | "closed"; labels: string[]; body: string }>;
  unreadable?: boolean;
  reads: unknown[][];
  writes: unknown[][];
};

/** The steps of one test, given the temporary directory they may write to. */
export type TemporaryDirectoryBody<T> = (directory: string) => T;

/** The inputs of one emergency-priority tick beyond its rows: the temporary state directory, the tracker, and the option and clock. */
export type EmergencyTickInput = {
  directory: string;
  seeded: World;
  emergency?: EmergencyPriorityOption;
  minutes?: number;
};

/** Puts the standard error stream back the way it was. */
export type StderrRestorer = () => void;

/** A read of the fake code host's rows, as the gate's tests wrap it. */
export type RowsRead = (request: never) => unknown;

/** The arguments of one label's events being seeded for one row. */
export type SeedLabelEventsInput = { label: string; row: number; lines: string; minute: number };

/** An order as these tests read it: only the subject it is about. */
export type SubjectOrder = { subject: string };

/** An order as these tests read it: only whether it asks for a fresh instance. */
export type StartFreshOrder = { startFresh?: boolean };
