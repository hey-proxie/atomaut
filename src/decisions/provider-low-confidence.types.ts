import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { LabelledRowRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import type { ConfidenceRow } from "./provider-confidence.types.ts";

/** The thresholds a question is judged by: the fewest decisions asked, and the share held back that it must exceed. */
export type LowConfidenceOptions = { minDecisions?: number; share?: number };

/** Whether a question has come up: `settled`, `still-low`, `too-few` decisions to say, or `not-asked` in the window. */
export type QuestionVerdict = "settled" | "still-low" | "too-few" | "not-asked";

/** The code host's program as this program runs it: arguments in, stdout out, a throw on a refusal. */
export type Gh = RowsRun;

/** What filing the rows of the low-confidence questions reads and writes: the uses on, the code host's program, the repository, the filer and the session. */
export type FilingIo = {
  /** The uses the provider may be asked about: empty with no `jev` provider declared, and otherwise those switched on. Anything else is not read and not filed. */
  uses: ReadonlySet<string>;
  run: Gh;
  repo: string;
  fileRow: (argv: string[]) => string;
  session?: string;
  options?: LowConfidenceOptions;
};

/** What filing a question came to: the row it was filed as, why it was not filed, or why it was refused. */
export type Outcome = { filed: string } | { skipped: string } | { refused: string };

/** A row of the class as the tracker lists it. */
export type Tracked = LabelledRowRead;

/** The questions a run would file, and the ones it holds back by key. */
export type CandidatePlan = { file: ConfidenceRow[]; skipped: Record<string, Outcome> };

/** The class's rows as the tracker lists them, or why the listing cannot be read. */
export type TrackedListing = Tracked[] | { unreadable: string };

/** An error that may carry a `message`. */
export type ErrorWithMessage = { message?: unknown };

/** An error that may carry the `stderr` of the program that threw it. */
export type ErrorWithStderr = { stderr?: unknown };

/** The code host's program and the home tracker's repository. */
export type LiveTracker = { run: Gh; repo: string };

/** One question's verdict, with its row when the window asked it. */
export type VerdictOfQuestion = { verdict: QuestionVerdict; row?: ConfidenceRow };

/** One decision line as the test writes it: its answers by question, with the reason a refusal or a floor gives. */
export type Line = Record<string, unknown>;

/** One decision line the test builds: its use, its question, the answer it gave and when it was made. */
export type LineInput = { use: string; question: string; answer: Line; at?: number };

/** How many decisions of one question a test makes, and how many of them the floor held back and a refusal took. */
export type DecisionCounts = { total: number; held: number; refusals?: number };

/** A row of the class as the fake tracker holds it. */
export type TrackedRow = { number: number; title: string; state: string; closedAt: string | null };

/** The filing a test makes, with the tracker and the filer it is given. */
export type IoOptions = { tracked: { run: () => string }; fileRow: { fileRow: (argv: string[]) => string }; uses?: ReadonlySet<string> };

/** How the fake filer is made: the message a refusal says, when it refuses. */
export type FilerOptions = { refuse?: string };

/** How the fake tracker is made: the message its listing refuses with, when it does. */
export type TrackerOptions = { listFails?: string };

/** A question the filing held back, with why. */
export type SkippedOutcome = { skipped: string };

/** A question the filing was refused for, with why. */
export type RefusedOutcome = { refused: string };
