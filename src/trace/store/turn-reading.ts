/**
 * Turns of a transcript, built from its records in one pass: the cost and the tool calls of each message, the time it ran, and the GitHub and repository writes it made.
 */

import type { Rec,TranscriptRecord } from "../../ticket-mode/outcomes/jsonl-records.types.ts";
import { costOf } from "../../ticket-mode/outcomes/prices.ts";
import { tokensOf } from "../../ticket-mode/outcomes/tokens.ts";
import type { TraceEvent } from "./event-types.ts";
import type { EffortField,ListedSubjects, MessageGroup, TurnRead, TurnsReadInput } from "./turn-reading.types.ts";
import { blocksOf } from "./turn-reading/message-records.ts";
import { toolMsBefore } from "./turn-reading/tool-time.ts";
import { ghCommandsOf,repositoryWriteOf, touchesOf } from "./turn-reading/writes.ts";

/**
 * The several subjects a wake's key named, as event fields: present only when it named several, so an event with one subject is the shape it always was.
 * @param subjects the rows and pull requests a wake's key named
 * @param subjects.rows the rows the key named, when it named several
 * @param subjects.prs the pull requests the key named, when it named several
 */
export const listedBy = ({ rows, prs }: ListedSubjects) => ({ ...(rows && { rows }), ...(prs && { prs }) });

/**
 * One turn per `message.id`, from its last record. `priorAt` is the time of the record before this read began, for the wall-clock of a turn that is the first thing in it, and `sinceCall`
 * what that read left of the call this one's first message may follow (`sinceLastAssistant`).
 * @param args the records of the read and what the turns need of them, as one object
 * @param args.records the transcript's records
 * @param args.groups the messages of the records, one group per message id
 * @param args.session the session the turns belong to
 * @param args.transcript the id of the transcript the turns were read from
 * @param args.owner the wake a turn at a given time belongs to
 * @param args.priorAt the time of the record before this read began, or `null`
 * @param args.sinceCall what the read left of the call its first message may follow
 * @param args.rowRepository the name of the primary repository
 * @param args.before the calls each message follows, by message id
 */
export function turnsOf({ records, groups, session, transcript, owner, priorAt, sinceCall, rowRepository, before: callsBefore }: TurnsReadInput): TraceEvent[] {
  const timeBefore = recordBefore(records, priorAt);
  const timeline = [...sinceCall, ...records];
  const assistantAt = assistantBefore(timeline, priorAt);
  const read: TurnRead = { records, timeBefore, timeline, assistantAt, sinceCall, before: callsBefore, owner, session, transcript, rowRepository };
  return groups.map((group) => turnOf(group, read));
}

function turnOf(group: MessageGroup, read: TurnRead): TraceEvent {
  const { id: messageId, record } = group;
  const { endedAt, own, tokens, blocks, wallClockMs, toolMs, toolRead, toolCall } = turnParts(group, read);
  return {
    id: `turn:${messageId}`, kind: "turn", source: "transcript", at: endedAt, session: read.session, transcript: read.transcript, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own), cause: own.cause,
    causeKey: own.causeKey, wakeId: own.id, model: record.message.model, tokens, costUsd: costOf(record.message.model, tokens) ?? undefined, toolRead: toolRead ?? "none",
    wallClockMs: wallClockMs ?? undefined, toolMs: toolMs ?? "none", toolCall: toolMs === null ? "none" : (toolCall ?? "none"),
    sidechain: record.isSidechain === true, ...effortOf(record),
    ...touchesOf(blocks, read.rowRepository), repoWrite: repositoryWriteOf(blocks), ghCommands: ghCommandsOf(blocks),
  };
}

function turnParts({ id: messageId, first, last, record }: MessageGroup, read: TurnRead) {
  const endedAt = read.records[last].at;
  const previous = read.timeBefore[first];
  const tokens = tokensOf(record.message.usage);
  const own = read.owner(endedAt);
  const blocks = blocksOf(read.records, { id: messageId, first, last });
  const inTimeline = read.sinceCall.length + first;
  const toolMs = toolMsBefore(read.timeline, inTimeline, read.assistantAt[inTimeline]);
  const { toolRead = null, toolCall = null } = read.before.get(messageId) ?? {};
  return { endedAt, own, tokens, blocks, wallClockMs: previous === null || Number.isNaN(endedAt) ? null : Math.max(0, endedAt - previous), toolMs, toolRead, toolCall };
}

/**
 * The effort a turn ran at, as the transcript record names it: `perTurnEffort` (the turn's own) before `effort` (the session's). MEASURED on Claude Code 2.1.296, where the two agree on
 * every one of 43,000+ assistant records and neither is on a record an older client wrote. Present only when the record carried one: an absent effort is unknown, never `low`.
 * @param record the transcript record of the turn
 */
function effortOf(record: TranscriptRecord): EffortField {
  const named = [record?.perTurnEffort, record?.effort].find((value): value is string => typeof value === "string" && value !== "");
  return named === undefined ? {} : { effort: named };
}

/**
 * For each position, the time of the last record before it that has one, in one pass (a search per message was quadratic in the file).
 * @param records the records of the read
 * @param priorAt the time of the record before this read began, or `null`
 */
function recordBefore(records: Rec[], priorAt: number | null) {
  let latest = priorAt;
  return records.map(({ at }) => {
    const before = latest;
    if (!Number.isNaN(at)) latest = at;
    return before;
  });
}

/**
 * For each position, the time of the last ASSISTANT record before it (`priorAt` before the first one of this read), in one pass: where a tool call's run begins.
 * @param records the records of the read
 * @param priorAt the time of the record before this read began, or `null`
 */
function assistantBefore(records: Rec[], priorAt: number | null) {
  let latest = priorAt;
  return records.map(({ at, record }) => {
    const before = latest;
    if (record?.type === "assistant" && !Number.isNaN(at)) latest = at;
    return before;
  });
}
