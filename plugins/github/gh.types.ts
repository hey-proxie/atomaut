

/** What a runner is made with: the variables a call sets on top of the process's own, the timeout, the names of variables to take off, and where the echo of stderr goes. */
export type RunnerOptions = Readonly<{ environment?: Readonly<Record<string, string>>; withoutEnv?: () => readonly string[]; echo?: (text: string) => void; timeoutMs?: number }>;

/** What a recording fake `exec` answers a call with: its status and the text it printed. */
export type RecordingAnswer = { status: number | null; stdout?: string; stderr?: string };

/** One call a recording fake `exec` was asked to run. */
export type RecordedExec = { file: string; args: readonly string[]; options: unknown };

/** The options of a call that names the variables to take off its environment. */
export type WithoutEnvironmentOption = { withoutEnv: unknown };

/** The options of a call that names the environment it runs with. */
export type EnvironmentOption = { env: unknown };

/** The options of a client attempt: the time it is cut at, when given. */
export type AttemptOptions = { attemptMs?: number };

/** One attempt the client makes, given the signal that aborts it. */
export type AttemptRun<T> = (signal: AbortSignal) => Promise<T>;
