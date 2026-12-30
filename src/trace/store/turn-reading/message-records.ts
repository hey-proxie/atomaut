/**
 * What the records of one message hold.
 */

import type { Rec, TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { MessagePosition, TypedBlock } from "../turn-reading.types.ts";

/**
 * The records of one API message: `first` to `last` may hold other records between its blocks.
 * @param records the records of the read
 * @param group the message whose records these are
 * @param group.id the message's id
 * @param group.first the position of its first block
 * @param group.last the position of its last block
 */
export function blocksOf(records: Rec[], { id, first, last }: MessagePosition): Rec[] {
  return records.slice(first, last + 1).filter(({ record }) => record?.message?.id === id);
}

export const doesHoldToolResult = (record: TranscriptRecord): boolean => Array.isArray(record.message?.content) && record.message.content.some((block: TypedBlock) => block?.type === "tool_result");
