import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import type { readStream } from "./headless-pilot.ts";

/** The names of a row's labels, as the fixtures write them. */
export type Labels = string[];

/** A `gh` runner: it takes the arguments and returns the output. */
export type GhRun = (arguments_: string[]) => string;

/** Writes one line of the dry run's output. */
export type LogLine = (line: string) => void;

/** The binary and the checkout the end-to-end tests build once. */
export type BuiltRig = { checkout: string; claudeBin: string };

/** The end-to-end tests' one build, kept until a test asks for it. */
export type BuiltCache = { rig?: BuiltRig };

/** The profile fields a launch is checked against. */
export type ProfileFields = { kind: string; model: string; effort: string };

/** The caps a run is bounded by: its turns and its dollars. */
export type Caps = { maxTurns: number; maxBudgetUsd: number };

/** The parts of a row's issue the pilot reads. */
export type Issue = { number: number; state: string; title: string; body: string; labels: { name: string }[] };

/** A refusal: its name, and the sentence a person reads about it. */
export type Refusal = { refusal: string; why: string };

/** How `claude` and the Acceptance's shell are started: `spawnSync`, as far as the pilot reads it. */
export type Spawn = (command: string, arguments_: string[], options: SpawnSyncOptionsWithStringEncoding) => { status: number | null; stdout: string; error?: Error };

/** What stands in for `gh`, `git`, the process start, the Claude binary and the folders of a run, each optional. */
export type Dependencies = { gh?: GhRun; git?: GhRun; spawn?: Spawn; claudeBin?: string; scratch?: string; checkout?: string;
  recordDir?: string; configDir?: string; out?: LogLine };

/** The options of one pilot run: the row, the issue that names it, its caps, and whether it only prints. */
export type PilotOptions = { row: number; namedOn: number; caps: Partial<Caps>; dryRun: boolean; };

/** What a pilot run ends in: refused with its reason, printed on a dry run, or run and recorded. */
export type PilotOutcome = { refused: Refusal; } | { dryRun: true; args: string[]; order: string; } | { record: object; path: string; };

/** One row's claimed facts, with the launch arguments and the order its run is given. */
export type PilotRun = { issue: Issue; caps: Caps; args: string[]; order: string; worktree: string; branch: string; row: number; namedOn: number; };

/** What a run is started with, before the row is read. */
export type WorktreeRunInput = { issue: Issue; caps: Partial<Caps>; dryRun: boolean; row: number; namedOn: number };

/** The row, the caps and the issue that names the row, for the refusals that need no row read. */
export type EarlyRefusalInput = { row: number; caps: Partial<Caps>; namedOn: number };

/** The named issue and the row's own issue, for the refusals that need the row. */
export type RowRefusalInput = { row: number; namedOn: number; namedBody: string; issue: Issue };

/** The row and the issue that names it, for the refusal about the named list. */
export type NamedRefusalInput = { row: number; namedOn: number; namedBody: string };

/** The row and its own issue, for the refusal about the issue's state, claim, fleet and Acceptance. */
export type IssueRefusalInput = { row: number; issue: Issue };

/** The row's issue, the session label it is addressed to, and where its worktree and branch are. */
export type PilotOrderInput = { issue: Issue; label: string; worktree: string; branch: string };

/** The `claude` binary, its arguments, the order it is sent and the directory it runs in. */
export type LaunchInput = { claudeBin: string; args: string[]; order: string; cwd: string };

/** What one `claude` launch left: its exit status, why it could not start, and its standard output. */
export type LaunchedRun = { exit: number | null; launchError: string | null; stdout: string };

/** What the stream of a run says: the session id and the `result` record. */
export type StreamRead = ReturnType<typeof readStream>;

/** What a run's record is made from: the launch, the stream and the Acceptance's exit code. */
export type RecordInputs = { launched: LaunchedRun; stream: StreamRead; acceptanceExit: number | null; };

/** The git runner, the checkout, and the worktree and branch to add. */
export type WorktreeInput = { git: (arguments_: string[]) => string; checkout: string; worktree: string; branch: string; };

/** The session to find a transcript by, and the config directory to look in. */
export type TraceCostInput = { sessionId: string | null; configDir: string; };

/** The trace store's cost of one transcript, or nulls where the transcript cannot be found. */
export type TraceCost = { traceCostUsd: number | null; traceApiCalls: number | null; unpricedTurns: number | null; transcript: string | null; };

/** A request for one row's snapshot: the repository, the row number and the `gh` runner that reads it. */
export type SnapshotAsk = { repo: string; number: number; run: (arguments_: string[]) => string };
