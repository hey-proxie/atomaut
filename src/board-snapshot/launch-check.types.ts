import type { GitFs } from "./snapshot-directory.types.ts";

/** The options of the launch check: the directory the launch is from, and the filesystem reads. */
export type LaunchCheckOptions = { cwd?: string; fs?: GitFs; };

/** The options of the launch gate: where its lines are written, and the launch's directory, filesystem and environment. */
export type LaunchGateOptions = { write?: (text: string) => void; cwd?: string; fs?: GitFs; env?: Record<string, string | undefined>; };

/** The options of the launch decision: the launch's directory, filesystem and environment. */
export type LaunchDecisionOptions = { cwd?: string; fs?: GitFs; env?: Record<string, string | undefined>; };

/** What a launch decision answers: the refusal to print, or the notice of an override, and at most one of them. */
export type LaunchDecision = { refusal: string | null; notice: string | null; };

/** The launch directory and filesystem the refusal itself is read from, both given. */
export type LaunchCheckTarget = { cwd: string; fs: GitFs; };
