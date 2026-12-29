/** A stage that is a child process, which runs while the stages after it in the list do, up to one that names it in `after`. */
export interface ChildStage {
  kind: "child";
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

/** What one run leaves in the check log: when it started, the label that names its ticket, how its stages ended, the test files it ran, and whether the selection fell back to the whole suite. */
export interface RunRecord {
  at: number;
  label: string;
  run: StagedRun;
  testFiles: number;
  mode: "fallback" | "selected";
}

/** Receives the exit status of a child process once it has ended. */
export type StatusHandler = (status: number) => void;

/** A piece of work that answers a value, run in this process. */
export type Work<T> = () => T;

/** Puts back what the console printed to before it was sent to a file. */
export type RestoreConsole = () => void;

/** Writes one line of text somewhere it can be read later. */
export type LineWriter = (text: string) => void;

/** Whether a run has been told to end: set by its `SIGTERM` handler while the stages run. */
export type Ending = { isEnded: boolean };

/** What the inline stages of a run are run with: how each started child ends, the file a stage's output goes to, and whether the run has been told to end. */
export type InlineRun = { children: ReadonlyMap<string, Promise<StageResult>>; outputOf: OutputOf; ending: Ending };
