/** How a shell worker's script is run: in its folder, with its environment. */
export type ShellWorkerOptions = { cwd: string; env: Record<string, string> };

/** The source a fixture was built from: the base commit it starts at and the merged commit it is expected to reach. */
export type BuiltSource = { baseSha: string; merged: string };
