// @ts-check

import { log } from "../pool/pool-state.ts";
import type { Listing } from "./pool-base-merge.types.ts";

/**
 * `listing`, or one that found nothing when it has not settled within `ms` (a fetch or a merge that hangs must not leave the pull request unanswered for ever) (the board then starts the round without the files). Never rejects, and leaves no timer behind.
 * @param ms how long the listing may take, in milliseconds
 * @param listing the listing of the conflict's files
 */
export async function listedWithin(ms: number, listing: Promise<Listing>): Promise<Listing> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Listing>((resolve) => { timer = setTimeout(() => { log("the files of a conflict were not listed in time, so its round starts without them"); resolve({ files: null, baseSha: null }); }, ms); });
  try {
    return await Promise.race([listing, late]);
  } finally {
    clearTimeout(timer);
  }
}

