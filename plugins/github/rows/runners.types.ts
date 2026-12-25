import type { ExecOptions, PluginDeps as PluginDependencies } from "../../../src/plugins/manifest.ts";

/** The seams a runner of `gh` goes through: `exec` or `execAsync` (so a test injects the answer), `log`, and the process's `env`. Core's real seams are the ones that spawn. */
export type Seams = Pick<PluginDependencies, "exec" | "execAsync" | "log" | "env">;

/** One call the injected `exec` received: the program, its arguments, and the options it was given. */
export type CalledExec = { file: string; args: readonly string[]; options: ExecOptions };

/** A failure that carries the code a Node error gives, such as `ETIMEDOUT` or `ENOENT`. */
export type NodeErrorCode = { code?: string };

/** An error from a run that exited with a status. */
export type ExitedError = Error & { status?: number };

/** How the stub `gh` of a test behaves: its exit code, and how long it sleeps before it answers. */
export type StubGhOptions = { exitCode?: number; sleepSeconds?: number };
