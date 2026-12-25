/** One program to run under a time limit, and what the report calls it. */
export interface BoundedRun {
  name: string;
  program: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  limitMs: number;
}

/** What a bounded run came to: its exit status, whether the limit stopped it, and its output. */
export interface BoundedRunResult {
  status: number | null;
  stopped: boolean;
  stderr: string;
  report: string;
}
