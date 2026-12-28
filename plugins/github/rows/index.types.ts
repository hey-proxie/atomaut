import type { AimedRun, BatchAnswer, BatchCall, GateRunOptions, RowsHelpers, RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AnsweringRun, AsyncRowsRun, RunnerRequest } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/** Reads the code host's read helpers, which are built only when an operation first needs them. */
export type RowsHelpersOf = () => RowsHelpers;

/**
 * The runners the plugin gives an operation whose caller hands none: `own` runs `gh` as the process's account, and `queue` runs it with the git environment variables a hook sets taken off (the merge queue's
 * dispatcher is started from a worktree, where they would aim `gh` at the wrong repository).
 */
export type RowsRunners = Readonly<{
  own: RowsRun; queue: RowsRun;
  /** `gh` as the process's own account, cut at the bound given (wake's reports, which read for longer than the usual 30 s). */
  within?: (timeoutMs: number, options?: { withoutGitEnv?: boolean }) => RowsRun;
  /** The work gate's executor's process (`gateRun`), and a batch of calls started at once (`runTogether`): absent, an operation that asks for one is refused. */
  gate?: (options: GateRunOptions) => AimedRun;
  together?: (request: { calls: BatchCall[]; env: NodeJS.ProcessEnv; callMs: number; graceMs: number; maxBuffer: number }) => BatchAnswer[];
  /** `gh` with the policy a caller names (where it runs, its bound and buffer, a guard): the plugin's one way to start a program for a caller that keeps its own policy (contract 1.11). */
  with?: (request: RunnerRequest) => RowsRun;
  withAsync?: (request: RunnerRequest) => AsyncRowsRun;
  withAnswer?: (request: RunnerRequest) => AnsweringRun;
}>;

/** The arguments of an operation on one row of a repository, through the `run` that calls `gh`. */
export type RepositoryRowArguments = { repo: string; number: number; run: RowsRun };

/** The arguments of an operation on a repository, through the `run` that calls `gh`. */
export type RepositoryArguments = { repo: string; run: RowsRun };

/** The arguments of an operation that lists at most `limit` rows of a repository, through the `run` that calls `gh`. */
export type RepositoryLimitArguments = { repo: string; limit: number; run: RowsRun };

/** A `gh` runner that takes an argument list and answers the text it printed. */
export type CommandRunner = (commandArguments: string[]) => string;

/** The output a refused `gh` call still printed, when it has any. */
export type RefusedRunOutput = { stdout?: string };

/** The failure of a refused `gh` run, as far as its text is read: what `gh` printed on stderr, and the message. */
export type RefusedRunFailure = { stderr?: unknown; message?: unknown };

/** A label, as the reads of GitHub name it. */
export type LabelName = { name: string };

/** Anything that carries the `run` its `gh` calls go through. */
export type RunCarrying = { run: RowsRun };

/** A label of a pull request's answer, as far as its name is read: the name when the answer has one. */
export type OptionalLabelName = { name?: unknown };

/** The `stderr` a failed `gh` call carries, as far as it is read. */
export type StderrCarrying = { stderr?: unknown };
