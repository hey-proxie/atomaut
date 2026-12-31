/** A stage that is a child process, which runs while the stages after it in the list do, up to one that names it in `after`. One with `after` of its own is started once those have ended. */
export interface ChildStage {
  kind: "child";
  /** The child stage, or stages, listed before this one that must have ended, however they did, before this one starts. */
  after?: string | readonly string[];
  name: string;
  command: string;
  args: readonly string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * A stage that runs in this process and blocks it until it ends. `run` is handed the file descriptor its child processes write their output to, and answers an exit status. What it prints through
 * `console` while it runs goes to the same file.
 */
export interface InlineStage {
  kind: "inline";
  name: string;
  run: (out: number) => number;
  /** The child stage, or stages, that must have ended, however they did, before this one starts. */
  after?: string | readonly string[];
}

/** A stage of a run: either a child process or a function that runs here. */
export type Stage = ChildStage | InlineStage;

/** The file a stage's output goes to. */
export type OutputOf = (stage: Stage) => string;

/** How one stage ended: its exit status and how many milliseconds it took. */
export interface StageResult {
  name: string;
  status: number;
  ms: number;
}

/** How a whole run ended: each stage's result in the order the stages were given, and the run's wall time in milliseconds. */
export interface StagedRun {
  stages: StageResult[];
  wallMs: number;
  /** True when the run was told to end while its stages ran. */
  isEnded?: boolean;
}

/** Whether a run has been told to end: set by its `SIGTERM` handler while the stages run. */
export type Ending = { isEnded: boolean };

/** Starts a child stage writing to the file `output`, its time kept in the directory `scratch`, and answers how it ended. */
export type StartChild = (stage: ChildStage, output: string, scratch: string) => Promise<StageResult>;

/** What a run's stages are started with: the directory for their files and what starts a child. */
export type StageMeans = { scratch: string; start: StartChild };

/** What the child stages of a run are started with: its {@link StageMeans}, and what {@link InlineRun} says of the run. */
export type ChildrenRun = StageMeans & Omit<InlineRun, "children">;

/** What a stage that takes its turn is run with: how each started child ends, the file a stage's output goes to, and whether the run has been told to end. */
export type InlineRun = { children: ReadonlyMap<string, Promise<StageResult>>; outputOf: OutputOf; ending: Ending };
