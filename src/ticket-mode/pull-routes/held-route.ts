// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import { isBehind, readHeld } from "../held-pulls/store.ts";
import type { HeldPullAnswer, HeldPullsRead } from "./held-route.types.ts";

/**
 * `GET /api/pulls/held` (HEY-679): each pull request the board holds now, its ticket, since when, and what it waits for. 503 when the record cannot be read or the board could not work out or write what is held now: neither list is ever given as an empty or a current one.
 * @param stateDirectory the board's state directory
 */
export async function heldRoute(stateDirectory: string | undefined): Promise<[number, unknown]> {
  if (stateDirectory === undefined) return [503, { error: "the board has no state directory to read held pull requests from" }];
  if (isBehind(stateDirectory)) return [503, { error: "the record of held pull requests is out of date: the board could not work out or write what is held now" }];
  const read = await attemptAsync(async () => readHeld(stateDirectory));
  if (!read.ok) return [503, { error: "the record of held pull requests cannot be read" }];
  const pulls = Object.entries(read.value).filter(([, { endedAt }]) => endedAt === undefined).map(([url, { key, since, waits }]): HeldPullAnswer => ({ url, key, since, waits }));
  return [200, { pulls } satisfies HeldPullsRead];
}
