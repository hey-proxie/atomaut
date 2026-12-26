/** How a command run with its standard input held open turned out. */
export type HeldRun = { hasEnded: boolean; code: number | null; stdout: string; stderr: string };

/** How a held command is run: in which folder, after which script, and for how long at most. */
export type HeldRunOptions = Readonly<{ cwd: string; environmentFile?: string; limitMs?: number }>;

/** The part of a worker's settings that names the script: the last argument of its SessionStart hook. */
export type ClosingSettings = Readonly<{ hooks: { SessionStart: { hooks: { type: string; command: string; args: string[] }[] }[] } }>;
