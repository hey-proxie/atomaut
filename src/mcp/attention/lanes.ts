// @ts-check
/**
 * `needs_attention`'s five lanes (HEY-160). "Needs you" had grown to about 90 items, and most were not a person's decision: a finding held by the daily cap is filed on a later day by itself, and a long wait is the managing agent's to watch.
 * Only the first lane counts as needs you.
 *
 * - `needs-you`: a person must decide or act: a session ask, a trust defect, a Needs-you card, an After-merge check that waits on a person, the host's Claude login, a repository the board holds, a new-ticket request that failed for good, a pull request a person handed the board (`follow_pr`) that is red, conflicts, or has a review that asks for changes or a decision (one red on its description alone, edited since, is watching until its rerun fails or does not start, HEY-369), and a finding held for an escalation item, and a pull request a review sent back that could not be taken out of the merge queue, or merged anyway.
 * - `findings-waiting`: every other held filing, which the board files itself or a person releases.
 * - `gathered`: a finding gathered for a rule (HEY-609), which the board never files by itself.
 * - `health`: the board, its tracker or its monitoring store is not working as it should.
 * - `watching`: every other kind, which the managing agent acts on with the tool the item names, and a kind a newer board serves that this version does not know.
 */
import { GATHERED_WORDS, SAME_REASON_WORDS } from "../../ticket-mode/board-filing/held/held-words.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import type { AttentionLane, LaneableItem } from "./lanes.types.ts";

/** The lanes, in the order an answer lists them. Findings waiting and the gathered ones are last (HEY-265): they are the longest, and an answer cut to its size must not lose the lanes somebody acts on, nor the item that says how many findings wait. */
export const ATTENTION_LANES = ["needs-you", "watching", "health", "findings-waiting", "gathered"] as const;

/** The kinds of item that wait on a person. */
const NEEDS_YOU: ReadonlySet<string> = new Set(["session-ask", "trust-defect", "needs-you", "person-check", "claude-login", "repo-held", "request-failed", "followed-pull", "review-hold-failed"]);

/** The kinds of item that say the board, its tracker or its monitoring store is not working as it should. */
const HEALTH: ReadonlySet<string> = new Set(["tracker-full", "workflow-not-starting", "not-starting", "run-frozen", "reviewer-missing", "store-restarted", "dashboard-not-installed", "github-allowance-low", "github-allowance-unread"]);

/** The words a held finding's reason holds when it is held for an escalation item, as the filing pass words it: the lane of an item read from a board that does not serve the held filings (`/api/filings`). */
const ESCALATION_HOLD = "in the escalation list's";

/**
 * The lane `item` is in: the lane it carries when the item was placed already (a held filing the board's groups placed), else by its kind. PURE.
 * @param item what the lane is asked of: its kind, its reason, and its lane when it carries one
 */
export function laneOf(item: LaneableItem): AttentionLane {
  if (item.lane !== undefined) return item.lane;
  if (NEEDS_YOU.has(item.kind)) return "needs-you";
  if (item.kind === "filing-held") return heldLaneOf(item.reason);
  return HEALTH.has(item.kind) ? "health" : "watching";
}

/**
 * The lane of a held filing read from a board that does not serve the held filings, by the words of its signal. PURE.
 * @param reason what the signal says
 */
function heldLaneOf(reason: string): AttentionLane {
  if (reason.includes(ESCALATION_HOLD) || reason.includes(SAME_REASON_WORDS)) return "needs-you";
  return reason.includes(GATHERED_WORDS) ? "gathered" : "findings-waiting";
}

/**
 * How many of `items` are in each lane. PURE.
 * @param items the items, each with its lane
 */
export const countsOf = (items: readonly Pick<AttentionItem, "lane">[]): Readonly<Record<AttentionLane, number>> =>
  Object.fromEntries(ATTENTION_LANES.map((lane) => [lane, items.filter((item) => item.lane === lane).length])) as Record<AttentionLane, number>;
