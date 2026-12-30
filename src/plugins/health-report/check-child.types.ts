import type { PickScope } from "../../ticket-mode/settings/index.types.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";

/** What the checks run on: this machine's state folder, Pick scope, clones and dependency epic, as the board started with them. */
export type CheckScope = Readonly<{ stateDir: string; pick: PickScope; clones: Readonly<Record<string, string>>; dependencyEpic?: string }>;

/** Whose checks to run, and on which host file. */
export type CheckRequest = CheckScope & Readonly<{ hostPath: string; plugin: string | null }>;

/** What a child found: the plugin its checks are of (the messaging plugin's, or null when the project enables none), and the checks. */
export type Found = Readonly<{ provider: string | null; checks: readonly PluginCheck[] }>;

export type CheckAnswer = Found | Readonly<{ error: string }>;

export type ChildResult = Readonly<{ status: number | null; stdout: string; stderr: string; stopped: boolean }>;

export type Printed = { stdout: string; stderr: string; stopped: boolean };

/** The handler that receives a child's result once it has run. */
export type ChildDone = (result: ChildResult) => void;
