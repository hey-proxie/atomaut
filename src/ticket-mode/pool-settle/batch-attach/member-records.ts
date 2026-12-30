// @ts-check
/**
 * What the queue records of each batch member when the run ends or is given up: planned, handed back, or given a fresh planner. PURE changes to the queue.
 */

import type { RoundEnd } from "../../outcomes/round-end.types.ts";
import { mergeWaits } from "../../plan-claims/batch-order.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { finish, park } from "../../queue/queue-transitions.ts";
import { batchPlanDone } from "../../queue/queue-transitions/plan-done.ts";
import type { HandedBackOutcome } from "../plan-attach.types.ts";
import { requeueFreshPlanner } from "../pool-replan-once.ts";
import { recordedRound, reportedUnread } from "../round-records.ts";
import type { GivenUpMember, MemberEndedRequest, MemberHandBack } from "./member-records.types.ts";

export function batchMemberEnded(queue: Queue, key: string, { ctx: context, settling, fresh, parks, id, ends }: MemberEndedRequest): Queue {
  const { now } = context;
  const handBack = settling.handedBack.get(key);
  const refused = settling.misplaced.get(key);
  const reported = reportedUnread(queue, { ends, key, at: now() });
  if (handBack !== undefined) return handBackMember(reported, key, { outcome: handBack.outcome, fresh: fresh.get(key), parks, at: now(), record: memberRecord(id, ends, key) });
  if (refused !== undefined) return finish(batchPlanDone(reported, key, { repo: null, waitMerged: [], now: now() }), key, { outcome: { kind: "needs-human", reason: refused }, now: now(), record: recordedRound(ends, key) });
  const place = settling.order.get(key);
  return batchPlanDone(reported, key, { repo: settling.placed.get(key) ?? place?.repo ?? null, waitMerged: mergeWaits(place), now: now() });
}

/** What a batch member handed back records of the run's round: the run's Claude session `id`, when herdr reported one, and its share of the round's `ends` for ticket `key`. PURE. */
export const memberRecord = (id: string | undefined, ends: ReadonlyMap<string, RoundEnd>, key: string): MemberHandBack["record"] => ({ ...(id !== undefined && { session: id }), ...recordedRound(ends, key) });

/** `queue` with batch member `key` handed back as `handBack` says. PURE. */
function handBackMember(queue: Queue, key: string, handBack: MemberHandBack): Queue {
  const { outcome, fresh, parks, at, record } = handBack;
  if (fresh === undefined) return (parks ? park : finish)(queue, key, { outcome, now: at, record });
  return requeueFreshPlanner(replace(queue, key, (each) => (record?.outcomeRun === undefined ? each : { ...each, outcomeRun: record.outcomeRun })), key, { copies: fresh, refusal: outcome.reason, at });
}

/** `queue` with batch member `key` settled as `member` says: handed back, with a fresh planner when it has one ({@link giveUpBatch}). PURE. */
export function givenUpMember(queue: Queue, key: string, member: GivenUpMember): Queue {
  const { given, fresh, parks, at, record } = member;
  const outcome: HandedBackOutcome = { kind: "needs-human", reason: fresh.has(key) ? given.why : given.reason };
  return handBackMember(queue, key, { outcome, fresh: fresh.get(key), parks, at, record });
}
