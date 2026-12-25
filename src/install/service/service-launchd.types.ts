import type { RunResult } from "../service.ts";

/** A stand-in launchd domain for a test: whether the label is loaded, how many prints lag behind a bootout, and answers by verb. */
export type LaunchdStandIn = Readonly<{
  /** Whether the label is in the domain when the test starts. */
  loaded?: boolean;
  /** How many `print`s after a bootout still find the label: launchd tears a job down after `bootout` has returned. */
  lag?: number;
  /** Answers that replace the stand-in's own, by launchctl verb. */
  answers?: Record<string, RunResult>;
}>;
