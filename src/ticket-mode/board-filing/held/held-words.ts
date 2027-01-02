// @ts-check
/** The words held filings are told in, by the tools and by the page (HEY-160): one place, with no import that reads a file, so the page can use it. PURE. */
import type { HeldWhy } from "./held.types.ts";
import type { GroupMemberRun } from "./held-words.types.ts";

/** What says a finding is gathered for a rule (HEY-609). `laneOf` places an item read from a board that does not serve the held filings by these words. */
export const GATHERED_WORDS = "gathered for a rule, not filed one by one";

/** What says several places of finished tickets give one reason (HEY-656). `laneOf` places such an item read from a board that does not serve the held filings by these words. */
export const SAME_REASON_WORDS = "a person decides: several places give the same reason";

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
  if (why === "one-page") return "a person decides: seen on one page only";
  if (why === "one-reading") return "a person decides: seen in one reading only";
  if (why === "gathered") return GATHERED_WORDS;
  if (why === "same-reason") return SAME_REASON_WORDS;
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
  const runs = [...new Set(rest.map(({ runKey }) => runKey ?? "the board"))];
  return `and ${rest.length} more like it: ${runs.join(", ")}`;
}
