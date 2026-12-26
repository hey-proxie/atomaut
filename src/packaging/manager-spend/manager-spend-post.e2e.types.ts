/** One case of the daily manager-spend test: what its declaration, store and reading hold, and which fake executables fail. */
export type CaseSetup = {
  declaration?: unknown;
  store?: string | false;
  reading?: string;
  ghFails?: boolean;
  traceFails?: boolean;
  /** Whether the host declares a `stateDir`, with the store in it. */
  declaresStateDirectory?: boolean;
};

/** What one run of the daily manager-spend script left: its exit, its output, and what the fake executables recorded. */
export type CaseRun = {
  directory: string; status: number | null; stderr: string; stdout: string;
  comments: string[]; trace: string[]; gh: string[]; marker: boolean;
};
