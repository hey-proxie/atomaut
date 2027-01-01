/**
 * Types of `stage.test.support.ts`.
 */
import type { CompetitiveSettings } from "../settings/index.types.ts";
import type { Reviewer } from "./review/review.types.ts";
import type { StageRequest } from "./stage.types.ts";

/** What a test waits to be so. */
export type Condition = () => boolean;

/** What a competition's record says of each program, as a test reads it. */
export type Recorded = Readonly<{ programs: readonly { key: string; shareUsd: number; end: { usd: number; note?: string; answer: { kind: string } } }[] }>;

export type StageWorld = Readonly<{ root: string; temporary: string; clone: string; request: StageRequest }>;

export type WorldOptions = Readonly<{
  fake?: string;
  /** The script of the fake reviewers. Without it, and with no `reviewer` or `claude`, none answers. */
  review?: string;
  reviewer?: Reviewer;
  claude?: string;
  settings?: () => CompetitiveSettings | undefined;
  cancelled?: AbortSignal;
  log?: (line: string) => void;
}>;

/** What a test reads of a reviewer's answer and of its findings file. */
export type Picked = Readonly<{ picked: string | null }>;

export type FindingsKept = Readonly<{ findings: readonly { candidate: string; summary: string; isProven: boolean; shown: string; quote?: string }[] }>;

export type OrdersKept = Readonly<{ asked: readonly { order: readonly string[] }[] }>;
