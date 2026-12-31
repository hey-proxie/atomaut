/** Whether the open pull requests of a repository could be listed, told to the rule of repeated reads. */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { OpenPullsNote } from "../pool-reviewers.types.ts";

/** Tells the rule of repeated reads of `context` whether the open pull requests of `repository` were listed (`isListed`); `notDone` is what follows when they were not. */
export function noteOpenPulls(context: PoolContext, repository: string, { isListed, notDone }: OpenPullsNote): void {
  const key = `open-pulls ${repository}`;
  if (isListed) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${repository}: its open pull requests could not be listed, so ${notDone}`, undone: "open pull requests are not listed for their reviewers" });
}
