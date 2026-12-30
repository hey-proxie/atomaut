import type { ClaimedRow, ClaimedRows } from "../closes-mismatch-check/closes-mismatch-check-program.ts";
import type { Lane } from "../ownership/lane-ownership.types.ts";
import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { OpenPull } from "../pr-open/region-and-claim-checks.types.ts";
import type { VerifyReading } from "../specs/verify-stamp.types.ts";
import type { HoldHost } from "../ticket-mode/pull-opening/hold-pull.types.ts";
import type { TicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.types.ts";
import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";

/** The part of an invocation a check reads: its body and its arguments. */
export type BodyAndRest = { body: string; rest: string[] };

/** A refusal: the message that says why nothing is sent, and the exit code of it when that is not the usage one. */
export type Refusal = { refusal: string; exitCode?: number };

/** The invocation a send checks, and the invocation as it was given. */
export type InvocationPair = { named: Invocation; given: Invocation };

/** The lines a mutation report prints, and whether any of them warns. */
export type MutationReport = { lines: string[]; warned: boolean; };

/** The line one mutation command prints, and whether it warns. */
export type MutationVerdict = { line: string; warned: boolean; };

/** The state of pull request `number` of `repository`, or null when the answer names none. */
export type PullStateReader = (repository: string, number: string) => string | null;

/** Whether the pull request an invocation names is merged or closed. */
export type Settlement = { isSettled: boolean };

/** The CLI entry's seams, which a test replaces to see what is wired. */
export type CliSeams = { run?: (options: MainOptions) => number; readTicket?: (environment: NodeJS.ProcessEnv) => Promise<TicketContext | number> };

/** The seams `main` takes: the readers and writers a test injects, and the output lines. */
export type MainSeams = {
          run?: (arguments_: string[]) => void; git?: (arguments_: string[]) => string;
          prHead?: (repository: string, number: string) => { ref: string; oid: string; } | null;
          /** Reads the state of the pull request an `edit` names; absent, it is taken for open. */
          pullState?: PullStateReader;
          /** Reads a branch's pull requests, to name its own one when an `edit` names another's (HEY-593). */
          branchPulls?: BranchPullsReader;
          runAcceptance?: (command: string) => number; runMutation?: (command: string) => number;
          owner?: () => string | null; rowBody?: (number: number, repository?: string) => string; rootFiles?: Set<string>;
          rowLabels?: (number: number, repository: string) => string[]; labelExists?: (name: string, repository?: string) => boolean;
          claimedRows?: (prRepository: string) => ClaimedRow[] | ClaimedRows | null;
          code?: readonly { key: string; repo: string; }[]; login?: () => string; lanes?: { lanes: Lane[]; };
          verifyStamp?: (body: string) => VerifyReading; write?: (path: string, text: string) => void;
          readFile?: (path: string) => string; branchHead?: (repository: string, branch: string) => string | null;
          openPulls?: (repository: string) => OpenPull[] | null;
          /** A ticket run's facts: its checks read the ticket, and the row's reads (rowBody, claimedRows, rowLabels, openPulls) do not run. */
          ticket?: TicketContext;
          /** What `--hold` reads and drafts a pull request through (HEY-561); the code host's own by default. */
          holdHost?: HoldHost;
          out?: (line: string) => void; err?: (line: string) => void;
};

/** What `main` runs with: the arguments after the script, this process's own by default, and the reads and writes to use in place of the real ones. */
export type MainOptions = Readonly<{ argv?: string[]; dependencies?: MainSeams }>;

/** The seams of a run, with the output defaults that `main` applies when a caller names none. */
export type Seams = MainSeams & { out: (line: string) => void; err: (line: string) => void; runMutation: (command: string) => number; };

/** The invocation `main` checks and sends: its mode, body, args, and the repository it opens in when that is not this tree's. */
export type Invocation = { mode: string; body: string; rest: string[]; crossRepo: string | null; };

/** The readers the invocation is asked of: git, the row body, the project's code, and the branch head. */
export type InvocationDependencies = {
  git?: (arguments_: string[]) => string; rowBody?: (number: number, repository?: string) => string; rootFiles?: Set<string>;
  code?: readonly { key: string; repo: string; }[]; branchHead?: (repository: string, branch: string) => string | null;
};

/** The refusals' seams: the invocation's mode, args and body, and the readers each refusal asks. */
export type HeadRefusalDependencies = {
  mode: string; rest: string[]; body: string; git?: (arguments_: string[]) => string; crossRepo: string | null;
  branchHead?: (repository: string, branch: string) => string | null; prHead?: (repository: string, number: string) => { ref: string; oid: string; } | null;
  branchPulls?: BranchPullsReader;
  login?: () => string; lanes?: { lanes: Lane[]; }; ticket?: TicketContext; owner?: () => string | null;
};

/** The body check's seams: the invocation's mode, args and body, the acceptance runner, and the readers the reports ask. */
export type AcceptanceStepDependencies = {
  mode: string; body: string; rest: string[]; git?: (arguments_: string[]) => string; runAcceptance?: (command: string) => number;
  readFile?: (path: string) => string; rowLabels?: (number: number, repository: string) => string[]; ticket?: TicketContext; out: (line: string) => void; err: (line: string) => void;
  isSettled: boolean;
};

export type BeforeBodyCheckInput = {
    isSettled: boolean;
    mode: string; rest: string[]; body: string;
    ticket?: TicketContext; git?: (arguments_: string[]) => string; rootFiles?: Set<string>; rowBody?: (number: number, repository?: string) => string;
    code?: readonly { key: string; repo: string; }[]; openPulls?: (repository: string) => OpenPull[] | null; claimedRows?: (prRepository: string) => ClaimedRow[] | ClaimedRows | null;
    out: (line: string) => void; err: (line: string) => void;
};

export type TicketBodyCheckInput = { isSettled: boolean; mode: string; rest: string[]; body: string; ticket: TicketContext; git?: (arguments_: string[]) => string; rootFiles?: Set<string>; out: (line: string) => void; err: (line: string) => void; };

/** Runs one command of an acceptance section, and gives its exit code. */
export type CommandRunner = (command: string) => number;

/** Writes one line of the report. */
export type LineWriter = (line: string) => void;

/** The request the code host's runner is asked with. */
export type RunnerRequest = Parameters<NonNullable<ReturnType<typeof createFakeCodeHost>["rows"]>["runnerWith"]>[0];

/** One run the code host's runner was asked for: the request, and its arguments. */
export type AskedRun = { request: RunnerRequest; args: readonly string[] };

/** A pull request the open-pulls fixture lists: its number and body. */
export type Pull = { number: number; body: string; };

/** Lists the open pull requests of one repository, or `null` when they cannot be read. */
export type OpenPullsOf = (repository: string) => Pull[] | null;

/** A call with `--hold`: the arguments without it, and the reason it gave. */
export type HoldCall = Readonly<{ argv: string[]; reason: string }>;
