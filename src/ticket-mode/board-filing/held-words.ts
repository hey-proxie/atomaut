// @ts-check
/** The words held filings are told in, by the tools and by the page (HEY-160): one place, with no import that reads a file, so the page can use it. PURE. */
import type { HeldWhy } from "./held.types.ts";
import type { GroupMemberRun } from "./held-words.types.ts";

/**
 * Why a filing is held, in words.
 * @param why the kind of hold
 * @param escalation the escalation item a finding names, or null
 */
export function whyWords(why: HeldWhy, escalation: string | null): string {
  if (why === "cap") return "held by the daily cap";
  if (why === "tracker-full") return "held: the tracker is near its issue limit";
  if (why === "writer") return "waiting for the ticket writer";
  if (why === "retry") return "held: the last try did not file it, and the board tries again";
  if (why === "moved") return "for another board: its repository is not one of this board's";
  return `a person decides: ${escalation === null ? "an escalation item" : `${escalation} area`}`;
}

/**
 * Who found a filing: its run's worker, or the board for a detector's item.
 * @param runKey the run's ticket key, or null
 */
export const foundByWords = (runKey: string | null): string => (runKey === null ? "the board" : `${runKey}'s worker`);

/**
 * The runs of a group's other members, as "and 3 more like it: HEY-110, HEY-128, HEY-130", or an empty string for a group of one. Each run is named once.
 * @param members the group's members, the first of which stands for it
 */
export function moreLikeIt(members: readonly GroupMemberRun[]): string {
  const rest = members.slice(1);
  if (rest.length === 0) return "";
  // eslint-disable-next-line unicorn/prefer-default-parameters -- a null run key is the board's own filing, which a destructuring default (undefined only) would not replace
  const runs = [...new Set(rest.map(({ runKey }) => runKey ?? "the board"))];
  return `and ${rest.length} more like it: ${runs.join(", ")}`;
}
