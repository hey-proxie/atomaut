/** One case of the manager-spend script: the declaration, the store, the reading and which fake tools fail. */
export type SpendSetup = {
  declaration?: unknown;
  store?: string | false;
  reading?: string;
  ghFails?: boolean;
  traceFails?: boolean;
  /** The host declares a `stateDir`, and the store is in it. */
  stateDir?: boolean;
};

/** What one run of the script left behind: its exit status, its output, and the comments, trace calls and marker it wrote. */
export type SpendRun = {
  directory: string; status: number | null; stderr: string; stdout: string;
  comments: string[]; trace: string[]; gh: string[]; marker: boolean;
};
