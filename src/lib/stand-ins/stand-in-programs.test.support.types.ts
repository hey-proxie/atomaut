/** One program the code asked for. `file` is its base name, and `env` what the call gave it, else this process's. */
export type Asked = { file: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; input: string };

/** What the program says. `status` is 0 when left out; `error` is the code of one that did not finish (`ETIMEDOUT`, `ENOENT`). */
export type Said = { status?: number; stdout?: string; stderr?: string; error?: string };

/** The stand-in: what `asked` is answered, or `undefined` for a program it does not know. */
export type StandIn = (asked: Asked) => Said | undefined;

/** The options a call to a program gave, as far as the stand-in reads them. */
export type ProgramOptions = { env?: NodeJS.ProcessEnv; cwd?: string | URL; input?: unknown; encoding?: string | null; stdio?: unknown };

/** What node's own call gets back for a program the stand-in answered: its status, signal, streams and error. */
export type Answered = { status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; error?: NodeJS.ErrnoException };

/** Answers one program start: the program, its arguments and its options, as the call gave them. */
export type Answer = (file: string, arguments_: readonly string[], options: ProgramOptions) => Answered;

/** One call to a program: its arguments, its options, and the callback it was given, if any. */
export type ProgramCall = { args: string[]; options: ProgramOptions; done?: (...said: unknown[]) => void };

/** The code under test, which may be asynchronous. */
export type CodeUnderTest<T> = () => T | Promise<T>;

/** The code under test, which is synchronous from end to end. */
export type SyncCodeUnderTest<T> = () => T;

/** Puts back what a stand-in replaced. */
export type Restore = () => void;

/** What a stand-in keeps: how to put node back, and how to fail for a program nobody answered. */
export type Standing = { restore: Restore; refuseUnanswered: Restore };

/** The error field of an answer for a program that did not run. */
export type FailedToRun = { error?: NodeJS.ErrnoException };

/** The streams of a synchronous call's result, as its options ask for them. */
export type CallOutput = { stdout?: string | Buffer; stderr?: string | Buffer; output: unknown[] | null };

/** How node starts a program: the program, then its arguments, options and callback, as far as they are given. */
export type ProgramStart = (file: string, ...rest: unknown[]) => unknown;
