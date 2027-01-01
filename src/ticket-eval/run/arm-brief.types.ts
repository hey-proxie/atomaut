/** What `arm-brief.ts` is asked, version 1. */
import type { Place } from "../../run-eval/worker.types.ts";

export type ArmRequest = Readonly<{
  version: 1;
  ticket: Readonly<{ key: string; title: string; description: string; branch: string }>;
  /** The repository's name without its owner. */
  repo: string;
  place: Place;
  attachments: readonly string[];
  now: number;
}>;
