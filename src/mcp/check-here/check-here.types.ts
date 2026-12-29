/** The types of `atomaut mcp`'s `check_here` and of its part of `check_in` (HEY-580). Types only. */
import type { HereVerdict } from "../../ticket-mode/check-here/check-here.types.ts";

/** One call as the board's `/api/checks-here` routes tell it: queued with what it waits for, running, or ended with its result. */
export type HereView = Readonly<{
  id: string;
  from: string;
  check: string;
  minutes: number;
  askedAt: number;
  state: "queued" | "running" | "ended";
  waits?: string;
  verdict?: HereVerdict;
  /** The result, the one text `answer_session_ask` takes as it stands. */
  text?: string;
  endedAt?: number;
}>;

/** The answer of `/api/checks-here`. */
export type ChecksHereRead = Readonly<{ checks: readonly HereView[] }>;

/** What a start answers: the run's id, and what it waits for when it does. */
export type StartedHere = Readonly<{ id: string; waits: string | null }>;
