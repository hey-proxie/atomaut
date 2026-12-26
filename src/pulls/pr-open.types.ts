import type { OpenPull } from "../pr-open/region-and-claim-checks.types.ts";
import type { ClaimedRow, ClaimedRows } from "../closes-mismatch-check-program.ts";
import type { TicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.types.ts";
import type { sendToGitHub } from "../pr-open/create-send-and-labels.ts";
import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

/** The part of an invocation a check reads: its body and its arguments. */
export type BodyAndRest = { body: string; rest: string[] };

/** A refusal: the message that says why nothing is sent. */
export type Refusal = { refusal: string };

/** The invocation a send checks, and the invocation as it was given. */
export type InvocationPair = { named: Invocation; given: Invocation };

/** The lines a mutation report prints, and whether any of them warns. */
export type MutationReport = { lines: string[]; warned: boolean; };

/** The line one mutation command prints, and whether it warns. */
export type MutationVerdict = { line: string; warned: boolean; };

/** The seams `main` takes: the readers and writers a test injects, and the output lines. */
export type MainSeams = {
          run?: (arguments_: string[]) => void; git?: (arguments_: string[]) => string;
          prHead?: (repository: string, number: string) => { ref: string; oid: string; } | null;
          runAcceptance?: (command: string) => number; runMutation?: (command: string) => number;
          owner?: () => string | null; rowBody?: (number: number, repository?: string) => string; rootFiles?: Set<string>;
          rowLabels?: (number: number, repository: string) => string[]; labelExists?: (name: string, repository?: string) => boolean;
          claimedRows?: (prRepository: string) => ClaimedRow[] | ClaimedRows | null;
          code?: readonly { key: string; repo: string; }[]; login?: () => string; lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null;
          verifyStamp?: (body: string) => import("../specs/verify-stamp.types.ts").VerifyReading; write?: (path: string, text: string) => void;
          readFile?: (path: string) => string; branchHead?: (repository: string, branch: string) => string | null;
          openPulls?: (repository: string) => OpenPull[] | null;
          ticket?: TicketContext;
          out?: (line: string) => void; err?: (line: string) => void;
};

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
  login?: () => string; lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null; ticket?: TicketContext; owner?: () => string | null;
};

/** The body check's seams: the invocation's mode, args and body, the acceptance runner, and the readers the reports ask. */
export type AcceptanceStepDependencies = {
  mode: string; body: string; rest: string[]; git?: (arguments_: string[]) => string; runAcceptance?: (command: string) => number;
  readFile?: (path: string) => string; rowLabels?: (number: number, repository: string) => string[]; ticket?: TicketContext; out: (line: string) => void; err: (line: string) => void;
};

export type BeforeBodyCheckInput = {
    mode: string; rest: string[]; body: string;
    ticket?: TicketContext; git?: (arguments_: string[]) => string; rootFiles?: Set<string>; rowBody?: (number: number, repository?: string) => string;
    code?: readonly { key: string; repo: string; }[]; openPulls?: (repository: string) => OpenPull[] | null; claimedRows?: (prRepository: string) => ClaimedRow[] | ClaimedRows | null;
    out: (line: string) => void; err: (line: string) => void;
};

export type TicketBodyCheckInput = { mode: string; rest: string[]; body: string; ticket: TicketContext; git?: (arguments_: string[]) => string; rootFiles?: Set<string>; out: (line: string) => void; err: (line: string) => void; };

/** Runs one command of an acceptance section, and gives its exit code. */
export type CommandRunner = (command: string) => number;

/** Writes one line of the report. */
export type LineWriter = (line: string) => void;

/** The options of one send in the tests: the sender's own seams, and the status the fake run exits with. */
export type SendOver = Partial<Parameters<typeof sendToGitHub>[2]> & { status?: number };

/** A queued entry the wrapper left: its directory and its id. */
export type QueuedFixture = { dir: string; id: string };

/** A queued entry attached to a send, with the steps that travel with it. */
export type AttachedQueued = { entry: QueuedFixture; steps: string[][]; };

/** The request the code host's runner is asked with. */
export type RunnerRequest = Parameters<NonNullable<ReturnType<typeof createFakeCodeHost>["rows"]>["runnerWith"]>[0];

/** One run the code host's runner was asked for: the request, and its arguments. */
export type AskedRun = { request: RunnerRequest; args: readonly string[] };

/** A pull request the open-pulls fixture lists: its number and body. */
export type Pull = { number: number; body: string; };

/** Lists the open pull requests of one repository, or `null` when they cannot be read. */
export type OpenPullsOf = (repository: string) => Pull[] | null;
