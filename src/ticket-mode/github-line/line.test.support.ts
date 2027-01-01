import type { JobLine } from "../../plugins/contracts/code-host/ci.types.ts";
import type { LineOptions } from "./line.test.support.types.ts";

export const MIN = 60_000;

/** A line whose jobs have waited `minutes` at `now`, with `running` jobs under way and the `openPulls` of its repositories. */
export const lineAt = (now: number, minutes: readonly number[], { running = 20, openPulls = {} }: LineOptions = {}): JobLine =>
  ({ running, waitingSince: minutes.map((waited) => now - waited * MIN), openPulls });
