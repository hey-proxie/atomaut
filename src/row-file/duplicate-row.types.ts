import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A row as the duplicate check names it: its number and its title. */
export type RowRef = { number: number; title: string };

/** An open row that shares enough title words with the filing to be asked about, with how many words it shares. */
export type Candidate = RowRef & { overlap: number };

/** The verdict on one pair of rows: whether they are the same change, the same defect, or one supersedes the other. */
export type Verdict = { sameChange: boolean; sameDefect: boolean; supersedes: boolean };

/** The check's outcome: the refusal to file, when there is one, and the warnings to print. */
export type DuplicateCheck = { refusal: string | null; warnings: string[] };

/** The verdict on one candidate row, paired with the candidate. */
export type CandidateVerdict = { candidate: Candidate; verdict: Verdict };

/** What a filing hands the duplicate check: the command, the row's title and body, its repository, and the decision providers. */
export type DuplicateInput = {
  argv: string[];
  title: string;
  /** The body being filed: its Region is half of every pair's state. */
  body: string;
  repo: string;
  /** The caller's own `gh`, handed on to the code host's reads; absent, the code host runs `gh` itself. */
  run?: RowsRun;
  host: DecisionDependencies["host"];
  /** Where the project's `decisions.json` and the decision log are; absent means no switches file and no log. */
  projectDir?: string;
  ledgerPath?: string;
  deps?: Omit<DecisionDependencies, "host" | "id" | "logPath" | "switchesPath">;
};

/** The `--distinct-from=<n>` values of a command: the numbers that parse, and the values that do not. */
export type DistinctFromFlags = { numbers: number[]; bad: string[] };

/** A decision provider's answer to a yes-or-no question: the value it gave, with a number for a score. */
export type ChoiceAnswer = { value: string | number };

/** What the refusal text is written from: the filing's title and repository, the row it matches, and the verdict. */
export type RefusalTextInput = { title: string; found: RowRef; verdict: Verdict; repo: string };

/** The options of {@link candidatesFor}: the rows to leave out. */
export type CandidateOptions = { skip?: readonly number[] };

/** A test's open row, as the fake board holds it: its number and its title. */
export type Open = { number: number; title: string };

/** A test's answers to the three questions: each question's value and its confidence. */
export type Says = Partial<Record<"sameChange" | "sameDefect" | "supersedes", [string, number]>>;

/** What a test says: one answer for every request, or one per request number. */
export type SaysOf = Says | ((requestNumber: number) => Says);

/** A request the fake provider received: its state and its questions. */
export type FakeRequest = { state: Record<string, unknown>; questions: Record<string, unknown> };

/** The init of a fake fetch: the body it was sent. */
export type FetchInit = { body: string };
