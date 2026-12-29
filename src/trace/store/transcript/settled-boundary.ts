/**
 * The part of one read of a transcript that is settled: its records and messages, and the byte before which none can still be gaining blocks.
 */
import { readRecords } from "../../../ticket-mode/outcomes/jsonl-records.ts";
import type { Rec, TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { MessageRecord } from "../transcript-record.types.ts";
import type { MessageGroup } from "../turn-reading.types.ts";
import type { Boundary, BoundaryInput, KeepInput } from "./settled-boundary.types.ts";

/**
 * A message whose last block is younger than this may still be gaining blocks, and its turn is built from the LAST one, so it is held back to the next run.
 * Measured 2026-10-04 on 80 transcripts (1,985 messages): the longest gap between two blocks of one message was 47 s, and blocks of one message are sometimes
 * separated by other records, so "a record follows it" does not settle a message and only its age does.
 */
export const QUIET_MS = 5 * 60 * 1000;

export function settledReadOf(text: string, now: number) {
  const { records, unreadable, end, tail } = readRecords(text);
  const groups = messageGroups(records);
  const { boundary, held, settleAt } = settledBoundary({ records, groups, end, now });
  return { records, groups, unreadable, end, tail, boundary, held, settleAt, settled: records.filter(({ start }) => start < boundary) };
}

/**
 * The byte before which everything is settled: the start of the earliest message still young enough to be gaining blocks, or `end`. A message is wholly before the
 * boundary or wholly after it: a settled message with blocks on both sides pulls the boundary back to its first block.
 * @param args the records of a read and the time it is made, as one object
 * @param args.records the transcript's records, each with its byte position and its time
 * @param args.groups the messages of the records, one group per message id
 * @param args.end the byte where the last complete record ends
 * @param args.now the time the read is made, in milliseconds since the epoch
 * @returns the boundary, the messages held back, and when the youngest settles
 */
function settledBoundary({ records, groups, end, now }: BoundaryInput): Boundary {
  const young = groups.filter((group) => now - records[group.last].at < QUIET_MS);
  const boundary = keepMessagesWhole({ records, groups, boundary: Math.min(end, ...young.map((group) => records[group.first].start)) });
  const held = groups.filter((group) => records[group.last].start >= boundary);
  const settleAt = young.length > 0 ? Math.max(...young.map((group) => records[group.last].at)) + QUIET_MS : null;
  return { boundary, held, settleAt };
}

function keepMessagesWhole({ records, groups, boundary }: KeepInput): number {
  let pulled = boundary;
  let before: number;
  do {
    before = pulled;
    pulled = pulledBackBy(records, groups, pulled);
  } while (!Object.is(before, pulled));
  return pulled;
}

/**
 * `pulled` moved back, in the order of `groups`, to the first block of each message that has blocks on both sides of it.
 * @param records the transcript's records, each with its byte position
 * @param groups the messages of the records
 * @param pulled the byte the boundary is at now
 */
function pulledBackBy(records: Rec[], groups: MessageGroup[], pulled: number): number {
  let next = pulled;
  for (const group of groups) {
    if (records[group.first].start < next && records[group.last].start >= next) next = records[group.first].start;
  }
  return next;
}

/**
 * One group per `message.id`: the position of its first and last block (in `records`) and its last record, whose usage is final.
 * A message is written once per content block, so its turn is built from the last record, whose usage is the final figure.
 */
function messageGroups(records: Rec[]): MessageGroup[] {
  const byMessage: Map<string, MessageGroup> = new Map();
  for (const [position, { record }] of records.entries()) {
    if (isMessageRecord(record)) byMessage.set(record.message.id, { id: record.message.id, first: byMessage.get(record.message.id)?.first ?? position, last: position, record });
  }
  return byMessage.values().toArray();
}

const isMessageRecord = (record: TranscriptRecord): record is MessageRecord => record?.type === "assistant" && Boolean(record.message?.id) && Boolean(record.message?.usage);
