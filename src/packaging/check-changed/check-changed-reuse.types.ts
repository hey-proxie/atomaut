import type { PlanGit } from "../../../scripts/check-changed/plan-git.ts";
import type { readRecord } from "../../../scripts/check-changed/test-reuse.ts";
import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";

/** The files of a tree, by path, with their text. */
export type Tree = Record<string, string>;

/** A repository held in memory, with the edits a case has made to it. */
export interface Repository { root: string; history: MemoryRepository; git: PlanGit; edit: (path: string, text: string) => void }

/** What a case of the plan switches, over the record and the environment it would otherwise read. */
export interface PlanSwitches { fresh?: boolean; env?: NodeJS.ProcessEnv; node?: string; record?: ReturnType<typeof readRecord> }

/** How a stand-in for rstest behaves in one run; `refusedIn` is the directory a guard marks the run for. */
export interface Outcome { failing?: string[]; killed?: boolean; noReport?: boolean; exit?: number; refusedIn?: string; editsWhileRunning?: { path: string; text: string } }

/** The files a run called, and the status the run returned. */
export interface ExecuteResult { calls: string[][]; status: number }

/** A way of spoiling the record of the last run, and its name in the test titles. */
export interface OtherRecord { name: string; spoil: (root: string) => void }
