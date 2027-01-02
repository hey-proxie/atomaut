// @ts-check
/**
 * What a route of the board refused with, and a note left to the owner (HEY-675).
 */
import { record } from "../../../queue-store/triage-record.ts";
import type { Standing } from "../standing.types.ts";
import type { Refused } from "./answer.types.ts";

/** The words of the refusal a route's `answer` carries. PURE. */
export const errorOf = (answer: unknown): string => String((answer as Refused | null)?.error ?? "no reason given");

/**
 * Leave `members` to the owner, each for `why`: triage tries no further with them.
 * @param stateDirectory the board's state directory
 * @param members the notes
 * @param why what stops it
 */
export async function leaveToOwner(stateDirectory: string, members: readonly Standing[], why: string): Promise<void> {
  if (members.length === 0) return;
  await record.saveVerdicts({ stateDir: stateDirectory }, members.map(({ kept }) => ({ ...kept, owner: why })));
}
