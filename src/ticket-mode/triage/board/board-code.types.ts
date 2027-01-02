/**
 * Types of `board-code.ts`.
 */
import type { MergedPull, Repository } from "../triage.types.ts";

/** Runs git in `clone`, and answers what it printed. */
export type Git = (clone: string, commandArguments: readonly string[]) => Promise<string>;

/** A clone to read: its name, its folder and the day the merges are listed from. */
export type CloneAsk = Readonly<{ name: string; clone: string; since: string }>;

export type CloneRead = Readonly<{ repository?: Repository; merged?: readonly MergedPull[]; failure?: string }>;

export type BoardCode = Readonly<{ repositories: readonly Repository[]; merged: readonly MergedPull[]; failures: readonly string[] }>;
