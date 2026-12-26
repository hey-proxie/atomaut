import type { HostConfig } from "../host/host-config.ts";

/** The logins the host declares as its own, in the two shapes `gh pr list --json author` spells them: `exact` names an account and `pattern` names an App's bot login. */
export type DeclaredIdentities = { exact: readonly string[]; pattern: readonly RegExp[]; };

/** The seams of `declaredIdentities`: the host declaration, and the user-account config directories beside it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out reads the home checkout's host file, and `null` is a host with no file, which tests pass to cover that reading
export type DeclaredIdentitiesOptions = { host?: HostConfig | null; configDirectories?: readonly string[]; };

/** The options of `workersAppLogin`: the host declaration, which is read from the home checkout when it is omitted. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out reads the home checkout's host file, and `null` is a host with no file, which tests pass to cover that reading
export type WorkersAppLoginOptions = { host?: HostConfig | null; };

/** The fields of a pull request that decide its trust: whether it comes from a fork, and its author. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives `author: null` for a deleted account, and a query that does not select the field leaves it out
export type TrustedPullRequest = { isCrossRepository?: unknown; author?: { login?: unknown; } | null; };

/** The fields of a pull request that an outside reviewer's prompt names: its number and its author. */
export type OutsidePullRequest = { number: number | string; author: { login?: unknown; } | null; };

/** A verdict the gate read from an outside reviewer's pane: the head it names, the verdict word, and the review body the door posts. */
export type OutsideVerdict = { head: string; verdict: "convinced" | "not-convinced"; body: string; };

/** The way the verdict door is run: the script, its arguments, and the environment it is given. */
export type DoorRun = (file: string, arguments_: string[], environment: Record<string, string>) => void;

/** A live outside reviewer: the session it runs in, and the pull request it reviews. */
export type OutsideReviewerSession = { session: string; pr: number; };

/** The inputs of one tick's pass over the outside reviewers. */
export type PostOutsideVerdictsInputs = {
  outside: readonly OutsideReviewerSession[]; read: (session: string) => string | null;
  env: (session: string) => Record<string, string>; door: string; run?: DoorRun;
  delivery?: boolean;
};

/** The inputs of one outside reviewer's pass: its session and pull request, and the gate's seams. */
export type OutsidePassInputs = {
  session: string; pr: number; read: (session: string) => string | null; env: (session: string) => Record<string, string>; door: string; run?: DoorRun; delivery: boolean;
};

/** What posting an outside verdict through the door came to: posted, or refused with the reason. */
export type VerdictPostOutcome = { posted: true; } | { refusal: string; };

/** The inputs of posting an outside verdict from the gate: the pull request, the verdict, the door's environment, the door, and how it is run. */
export type PostOutsideVerdictInputs = { pr: number; verdict: OutsideVerdict; env: Record<string, string>; door: string; run?: DoorRun; };

/** The inputs of running the door for a verdict, with the folder its file is written in. */
export type DoorRunInputs = { dir: string; pr: number; verdict: OutsideVerdict; env: Record<string, string>; door: string; run: DoorRun; };

/** The inputs of turning a failed door run into a refusal: the error it threw, and the verdict and pull request it was for. */
export type DoorFailureInputs = { err: unknown; pr: number; verdict: OutsideVerdict; };

/** The options of reading a verdict block: whether a block's BEGIN line may carry the pane's bullet. */
export type VerdictBlockOptions = { bulleted?: boolean; };

/** The lines of a pane as the block reader reads them: each line with its bullet taken off where the reader allows it, and the pull request. */
export type VerdictLines = { lines: readonly string[]; control: (line: string) => string; pr: number | string; };

/** The inputs of reading the block that opens at one line of a pane. */
export type VerdictBlockAtInputs = { lines: readonly string[]; lineIndex: number; control: (line: string) => string; pr: number | string; };

/** A verdict block read from a pane, and the index of the line that closes it. */
export type VerdictBlock = { verdict: OutsideVerdict; closing: number; };

/** The lines a `herdr` or `git` event log holds. */
export type Events = string[];

/** The fork flag and the author's login of a test pull request. */
export type ForkAndLogin = { crossRepository: boolean; login: string; };

/** The one field of an order a test reads: its cause. */
export type MadeOrder = { cause: string; };

/** An order or value that may carry its trust. */
export type TrustCarrier = { trust?: unknown };

/** A path a link step is given. */
export type PathArgument = { path: string; };

/** A door run as a test records it: the script, its arguments, its environment, and the body it was given. */
export type SeenDoorCall = { file: string; args: string[]; env: Record<string, string>; body: string; };

/** A door run as a test records it, without the script it ran. */
export type DoorCallRecord = { args: string[]; env: Record<string, string>; body: string; };

/** The state of reading a verdict pane from one line on: the newest verdict found so far, and the line to read next. */
export type BlockStep = { found: OutsideVerdict | null; lineIndex: number; };

/** The inputs of one step of reading a verdict pane. */
export type BlockStepInputs = VerdictLines & { step: BlockStep; };

/** The fields of a failed door run that carry its exit status. */
export type ExitStatusFields = { status?: number; };

/** The fields of a failed door run that carry its standard error. */
export type ErrorStderrFields = { stderr?: unknown; };
