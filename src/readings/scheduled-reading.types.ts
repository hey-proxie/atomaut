import type { CommentWithBody } from "./reading-schedule.types.ts";

/** What a reading needs of a row: its number, body and comments. */
export type ScheduledRow = {
  number: number;
  body: string | null | undefined;
  comments: readonly CommentWithBody[] | null | undefined;
};

/** Spawns `file` with `args` in `cwd` and resolves the stdout. Injected so a test spawns nothing. */
export type RunCommand = (file: string, arguments_: readonly string[], cwd: string) => Promise<string>;

/** The comparison a row declares for its reading, said on the row: met, not met, or a bound nobody could read. */
export type ExpectVerdict =
  | { kind: "met"; bound: string }
  | { kind: "not-met"; bound: string }
  | { kind: "unreadable"; text: string };

/** What one pass did with one row. `none` is a row that is not scheduled, or whose every reading is posted. */
export type ReadingRun =
  | { kind: "none" }
  | { kind: "not-due"; n: number; at: string }
  | { kind: "refused"; n: number | null; reason: string }
  | { kind: "failed"; n: number; reason: string }
  | { kind: "posted"; n: number; value: number; comment: string; verdict: ExpectVerdict | null };

/** The clock, the poster and the optional seams one pass over a row reads through. */
export type TakeDueReadingDependencies = {
  now: number;
  post: (rowNumber: number, comment: string) => Promise<void>;
  run?: RunCommand;
  reposRoot?: string;
};

/** Measures one checkout with the injected command runner, and answers the number it measured. */
export type Measurement = (checkout: string, run: RunCommand) => Promise<number>;

/** A row's declaration once it has been checked: the command, its measurement, and the checkout it is read in. */
export type Declaration = { command: string; measure: Measurement; checkout: string };

/** The inputs of measuring a declared reading and posting its record. */
export type MeasureAndPostArguments = { row: ScheduledRow; readingNumber: number; declaration: Declaration; dependencies: TakeDueReadingDependencies };

/** The outcome of one measurement: the number it read, or the reason it could not. */
export type Measured = { value: number } | { reason: string };

/** The inputs of the record a reading leaves on the row. */
export type ReadingCommentInput = { n: number; value: number; command: string; at: string; verdict: ExpectVerdict | null };
/** The first declared reading a row still owes: its number and the instant it is due. */
export type OwedReading = { n: number; at: string };
/** A declaration that cannot be run, with the reason it was refused. */
export type RefusedDeclaration = { refused: string };

/** A take that refused or failed, which names why in `reason`. */
export type ReasonedResult = { reason: string };

/** A take that read a number, such as the value a measurement made. */
export type ValuedResult = { value: number };

/** A call the test's fake command was asked to run: the file, its arguments and the folder it runs in. */
export type SpawnedCall = { file: string; args: readonly string[]; cwd: string };

/** A comment the test's fake posting recorded: the row it went on and its text. */
export type PostedComment = { row: number; comment: string };

/** A test body that is given the temporary root it works in. */
export type RootCheck = (root: string) => Promise<void>;
