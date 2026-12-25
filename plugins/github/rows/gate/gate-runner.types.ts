import type { BatchCall } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { ExecOptions } from "../../../../src/plugins/manifest.ts";

/** The calls a batch starts together, and the bounds and environment they run under. */
export type GhTogetherOptions = { calls: BatchCall[]; env: NodeJS.ProcessEnv; callMs: number; graceMs: number; maxBuffer: number };

/** How a batch's worker ended when it did not finish: its status, its standard error and any spawn error. */
export type BatchWorkerResult = { status: number | null; stderr: string; spawnError?: string };

/** One call the injected `exec` was made with: the program, its arguments and its options. */
export type CalledExec = { file: string; args: readonly string[]; options: ExecOptions };

/** A refusal read back from a thrown error: its code, status, signal and messages, each when there is one. */
export type RefusalDetail = { code?: string; status?: number | null; signal?: string | null; stderr?: string; message?: string };

/** The `code` a thrown error may carry, such as `ETIMEDOUT`. */
export type CodedError = { code?: string };

/** The `code` and `status` a thrown error may carry. */
export type CodedRefusal = { code?: string; status?: number | null };

/** A call that is expected to throw, and whose result is not used. */
export type ThrowingCall = () => unknown;

/** The body of a test that runs while a stub is first on PATH, and returns what it returns. */
export type StubbedBody<T> = () => T;

/** What a call threw, wrapped so that a thrown `undefined` is told from a call that threw nothing. */
export type ThrownError = { error: unknown };

/** The runner a gate hands its `gh` calls to: the arguments, and the repository the call is aimed at. */
export type GateRunner = (commandArguments: string[], repository?: string) => string;
