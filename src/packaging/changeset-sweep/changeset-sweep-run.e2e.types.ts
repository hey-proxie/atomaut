/** A scratch copy of a history: its bare remote, its checkout, and the remote's `main` before any run. */
export interface Fixture {
  scratch: string;
  remote: string;
  checkout: string;
  mainBefore: string;
}

/** What differs from the usual history: whether it was released, pruned on main, consumed more files, or released the README. */
export interface Shape {
  released?: boolean;
  prunedOnMain?: boolean;
  consumedExtras?: string[];
  releaseAlsoDeletesReadme?: boolean;
}

/** A commit on `ref` as `git fast-import` reads one: `from` is the mark it follows, and a file of null is deleted. */
export interface Commit {
  ref: string;
  from?: number;
  mark?: number;
  message: string;
  files: Record<string, string | null>;
}

/** Gives a copy of a history, built the first time it is asked for. */
export type FixtureCopy = () => Fixture;

/** One run of the sweep step: its exit status, its output, and the arguments each stand-in `gh` call was given. */
export interface SweepRun {
  status: number | null;
  output: string;
  ghCalls: string[];
}
