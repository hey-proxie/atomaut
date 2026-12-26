/** The outcome of one `sh` run: its exit status (null when it was killed) and both of its streams. */
export type Ran = { status: number | null; stdout: string; stderr: string };

/** How one `sh` run is started: its whole environment, the folder it runs in, and what it reads on stdin. */
export type Where = { env: NodeJS.ProcessEnv; cwd?: string; input?: string };
