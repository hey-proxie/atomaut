// @ts-check
import type { ProcessSpec, ProcessState } from "./record.types.ts";

/** What one run of `atomaut process` from a scope answers: its exit code and all it said. */
export type ProcessRun = Readonly<{ code: number; said: string }>;

/** What a command started by a test said, what its log holds, and how its state ends. */
export type ProcessOutput = Readonly<{ said: string; log: string; detail: string | undefined; status: string | undefined }>;

/** A look at what a test waits for: the value, or null while it is not there yet. */
export type Look<T> = () => Promise<T | null> | T | null;

/** The spec and state a test writes for a process, each left as the default when not given. */
export type RecordedOptions = Readonly<{ spec?: ProcessSpec; state?: ProcessState }>;

/** What a test's `systemd-run` does once the unit of the process in a folder lives. */
export type OnLaunch = (directory: string) => void;

/** A process a host test stops under processor pressure: its ticket's key, its name, and the JavaScript it runs. */
export type PressedProcess = Readonly<{ key: string; name: string; script: string }>;
