// @ts-check
import type { ExecResult } from "../../plugins/manifest.ts";
import type { DoctorLine } from "./observe/watch-model.types.ts";

/** Runs a file with its arguments and a timeout, and answers what it printed. */
export type ExecAsync = (file: string, commandArguments: readonly string[], options: { timeoutMs: number }) => Promise<ExecResult>;

/** The lines of this host's doctor, read from its child. */
export type DoctorLines = Readonly<{ lines: readonly DoctorLine[] }>;

/** The reason the doctor's child gave no lines. */
export type DoctorFailure = Readonly<{ failure: string }>;

/** One call the host-doctor test made to its child: the file, its arguments and its timeout. */
export type Asked = { file: string; args: readonly string[]; timeoutMs: number };
