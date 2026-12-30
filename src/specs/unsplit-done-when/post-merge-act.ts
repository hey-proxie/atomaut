/**
 * The items that are an act on the merged result, which the build row cannot take and a verify row must.
 */
import { firstMatch,QUOTED_SPAN, WITHIN } from "./done-when-items.ts";

const RAN = "(?:run|runs|ran|re-?runs?|execut(?:e|es|ed)|appl(?:y|ies|ied)|invok(?:e|es|ed))";
const TOLD = "(?:told|tell|tells|notif(?:y|ies|ied)|inform(?:s|ed)?|messag(?:e|es|ed)|ping(?:s|ed)?|comment(?:s|ed)?|post(?:s|ed)?|report(?:s|ed)?|say|says|said|writ(?:e|es|ten)|wrote|noted?)";
const LIVE_SYSTEM = "(?:host|box|machine|server|store|system|tracker|fleet|database)";
const LIVE_PLACE = String.raw`(?:on|against|in)\s+(?:the\s+(?:agents?|production|live|real)\s+${LIVE_SYSTEM}|the\s+host|production)`;
const SINCE_RELEASE = String.raw`(?:after|once|when|following)\s+(?:the\s+)?(?:release|(?:it\s+is\s+|it's\s+|is\s+)?(?:installed|released|deployed|published))`;
const IN_FORCE = String.raw`(?:is|are|has been|have been)\s+(?:now\s+)?(?:in force|in effect|live|installed|released|deployed|shipped|landed)`;
const POST_MERGE_VERB = `(?:${RAN}|${TOLD})`;
/**
 * A post-merge act is an act verb and a place or moment that exists only once the change is merged, in one sentence. It is refused where a reading is not: a reading is something the system says, and an act is something somebody does to the live system or tells another row.
 * The anchors stay narrow, because a false positive refuses a row someone can finish: `merged` alone is no anchor, a bare `run` is no act, and a bare mention of the merge commit is left out, since a test's description of code names one.
 */
const POST_MERGE_ACT: readonly RegExp[] = [
  new RegExp(String.raw`\b${RAN}\b${WITHIN}\b${LIVE_PLACE}\b`, "i"),
  new RegExp(String.raw`\b${LIVE_PLACE}\b${WITHIN}\b${RAN}\b`, "i"),
  /\blive\s+(?:run|apply)\b/i,
  new RegExp(String.raw`\b${TOLD}\b${WITHIN}\bthat\b${WITHIN}\b${IN_FORCE}\b`, "i"),
  /\bwith\s+the\s+merge\s+commit\b/i,
  new RegExp(String.raw`\b${TOLD}\b${WITHIN}\b(?:naming|citing|quoting|giving)\s+the\s+merge\s+commit\b`, "i"),
  new RegExp(String.raw`\b${POST_MERGE_VERB}\b${WITHIN}\b${SINCE_RELEASE}\b`, "i"),
  new RegExp(String.raw`\b${SINCE_RELEASE}\b${WITHIN}\b${POST_MERGE_VERB}\b`, "i"),
];

/** An item that SAYS the act is another row's (`they are their own VERIFY row`, `is NOT this row's item`) describes a split already made and asks nothing of this row (measured: #476). Only that wording disowns an act: `on its row` or `to another row` names where the act is done, so it is not disowned. */
const DISOWNED = /\bverify row\b|\b(?:own|separate|follow-up|second)\s+row\b|\bnot\s+(?:this|the)\s+row's\b/i;

/**
 * The phrase that makes an item an act on the merged result, or `null`. What an item QUOTES in code is a reference, never the ask (as for a live check).
 * @param item the Done-when item
 */
export function postMergeActEvidence(item: string): string | null {
  const bare = item.replaceAll(QUOTED_SPAN, " ");
  return DISOWNED.test(bare) ? null : firstMatch(POST_MERGE_ACT, bare)?.[0] ?? null;
}
