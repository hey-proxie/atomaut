// @ts-check
/**
 * Whether the notes about to be acted on are still the ones judged (HEY-675). A route of the board takes the whole group of each id it is given, and the held list is grouped again after every close and filing, so a group
 * can gain a finding nobody judged. This is asked right before each call.
 */
import { groupHeld } from "../../board-filing/held/held.ts";
import { readAll } from "../../board-filing/route/held-read.ts";
import { isCovering } from "./standing.ts";
import type { Standing } from "./standing.types.ts";

/**
 * Whether each of `members` is held now on the board of `stateDirectory`, in a group of its own id that holds nothing its verdict does not cover.
 * @param stateDirectory the board's state directory
 * @param members the notes about to be acted on
 */
export function isStillWhole(stateDirectory: string, members: readonly Standing[]): boolean {
  const groups = new Map(groupHeld(readAll(stateDirectory).held).map((group) => [group.id, group]));
  return members.every(({ kept }) => {
    const group = groups.get(kept.id);
    return group !== undefined && isCovering(kept, group);
  });
}
