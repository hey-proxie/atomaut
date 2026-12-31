// @ts-check
/**
 * Merging a group into the ticket that already says it: relations, one comment for a ticket whose title is only like the finding's, and the ledger's record.
 */
import { errorLine } from "../../failure-alerts/error-line.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { withFiled } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import { membersOf } from "../pending.ts";
import type { Covered, TicketGroup } from "../settle-group.types.ts";
import { withAlso } from "./filing-ticket.ts";
import { holdToRetry } from "./holding.ts";
import { isLinkedTo, relateOrRetry } from "./relating.ts";
import { commentFoundOnce } from "./same-defect.ts";
import { runKeysOf } from "./tracker-search.ts";

/**
 * Join `group` to the ticket that covers it: a detector's item is left alone for a while, and each finding is related to the ticket and recorded under it, its text kept as a comment when the ticket only says it in other words.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param covering the ticket
 */
export async function merge(state: PassState, group: TicketGroup, covering: Covered): Promise<void> {
  if (group.first.kind === "detector") return state.hush(group.first.id);
  if (covering.alike === true) return mergeAlike(state, group, covering.key);
  for (const member of [group.first, ...group.others]) await relateOrRetry(state, member, covering.key);
}

/**
 * Join `group` to the open ticket `key`, whose title is like its own or which names the same place: each run is related, then the finding is written as one comment, and only then is it recorded. A failure of either leaves the group held; relating again is harmless.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function mergeAlike(state: PassState, group: TicketGroup, key: string): Promise<void> {
  const members = membersOf(group);
  if (!(await isRelatedAndSaid(state, group, key))) {
    for (const { id } of members) state.hush(id);
    return holdToRetry(state, members, `it could not be joined to ${key}`);
  }
  for (const { id } of members) state.record((ledger) => withFiled(ledger, id, { key, now: state.at, counted: false }));
  state.say(`board filing: ${group.first.id} is joined to ${key}, whose title is like it or which names the same place, so nothing was filed`);
}

/**
 * Relate each run of `group` to the ticket `key` and comment the finding on it, answering whether both were done.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function isRelatedAndSaid(state: PassState, group: TicketGroup, key: string): Promise<boolean> {
  for (const runKey of runKeysOf(group)) if (!(await isLinkedTo(state, runKey, key))) return false;
  return isCommentedOnce(state, group, key);
}

/**
 * Comment the finding of `group` on the ticket `key`, unless it is there already, answering whether it is there now. A failure is said.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function isCommentedOnce(state: PassState, group: TicketGroup, key: string): Promise<boolean> {
  try {
    await commentFoundOnce(state.ctx.source, key, withAlso(state, group));
    return true;
  } catch (error) {
    state.say(errorLine(`board filing: ${group.first.id} could not be commented on ${key}: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: key }));
    return false;
  }
}
