// @ts-check
import { isRollUpCheck } from "../../ci/newest-check-run.ts";
import type { NameOfJob } from "./without-roll-up.types.ts";

/** `jobs`, each named by `nameOf`, without the roll-up job when another is named: it only says that one of the others failed, as the rounds read it. PURE. */
export function withoutRollUp<Job>(jobs: readonly Job[], nameOf: NameOfJob<Job>): readonly Job[] {
  const named = jobs.filter((job) => !isRollUpCheck(nameOf(job)));
  return named.length === 0 ? jobs : named;
}
