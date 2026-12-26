/** What one run of the guard script left behind: its exit status and both output streams. */
export type ScriptRun = Readonly<{ status: number | undefined; stdout: string; stderr: string }>;

/** Runs the guard script once and returns what it did; every test of one merge reads the same result. */
export type ScriptRunner = () => ScriptRun;

/** The fields a failed script spawn carries: its exit status and both output streams. */
export type ScriptFailure = { status?: number, stdout?: string, stderr?: string };

/** Returns the standard output of one spawn. */
export type ScriptOutput = () => string;
