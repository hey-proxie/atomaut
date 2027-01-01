/**
 * Types of `stage.test.support.ts`.
 */
import type { CompetitiveSettings } from "../settings/index.types.ts";
import type { StageRequest } from "./stage.types.ts";

/** What a test waits to be so. */
export type Condition = () => boolean;

/** What a competition's record says of each program, as a test reads it. */
export type Recorded = Readonly<{ programs: readonly { key: string; shareUsd: number; end: { usd: number; note?: string; answer: { kind: string } } }[] }>;

export type StageWorld = Readonly<{ root: string; temporary: string; clone: string; request: StageRequest }>;

export type WorldOptions = Readonly<{
  fake?: string;
  claude?: string;
  settings?: () => CompetitiveSettings | undefined;
  cancelled?: AbortSignal;
  log?: (line: string) => void;
}>;
