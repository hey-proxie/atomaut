/** One test's end, as `reporter.ts` writes it. */
export interface TestEvent {
  outcome: "test:pass" | "test:fail";
  name: string;
  nesting: number;
  skip?: string | boolean | undefined;
  todo?: string | boolean | undefined;
  type?: string | undefined;
}

/** What one run of one file left. */
export interface FileRun {
  /** The absolute path of the file. */
  file: string;
  /** The exit code, or null when a signal ended the run. */
  status: number | null;
  events: readonly TestEvent[];
}
