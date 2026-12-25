/**
 * Types of `host-install.ts` and its test: the seams the host install takes, and the program runner's answer and calls in the test.
 * @module
 */
import type { Run } from "../programs/plugin-install.types.ts";

/** The stand-ins of the host install: the program runner, the file test, the node binary and the environment, each the real one unless given. */
export type HostInstallSeams = {
  run?: (file: string, arguments_: string[], environment?: Record<string, string | undefined>) => ReturnType<Run>;
  exists?: (path: string) => boolean;
  node?: string;
  env?: NodeJS.ProcessEnv;
};

/** What the test's program runner answers: its status, and what it printed when given. */
export type RunnerAnswer = { status: number | null; stdout?: string; stderr?: string };

/** A program the test's runner was asked to run: the file, its arguments, and the environment it was given. */
export type RunnerCall = { file: string; args: string[]; env: Record<string, string | undefined> | undefined };
