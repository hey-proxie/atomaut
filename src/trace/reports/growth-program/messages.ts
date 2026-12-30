/**
 * A transcript's records as messages: one per API message, with its tools, commands and usage, and the seat the transcript belongs to.
 */

import { sessionOf } from "../../../accounts/token-audit/transcript-turns.ts";
import { isWake } from "../../../readings/wakes-per-row.ts";
import type { ContentBlock,TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Rec } from "../../store.ts";
import { readRecords,tokensOf } from "../../store.ts";
import type { Message, PositionedRecord } from "../growth.types.ts";

/**
 * The blocks of a record's message, none when its content is text or absent.
 * @param record the transcript record
 */
const blocksOf = (record: TranscriptRecord): ContentBlock[] => (Array.isArray(record?.message?.content) ? record.message.content : []);

/**
 * One name per tool call the record's blocks make.
 * @param record the transcript record
 */
const toolNamesOf = (record: TranscriptRecord): string[] => blocksOf(record)
  .filter((block: ContentBlock) => block?.type === "tool_use").map((block: ContentBlock) => String(block.name));

/**
 * The command of each Bash call the record's blocks make ("" for a call whose input names none, which reads as unparsed)
 * @param record the transcript record
 */
const bashCommandsOf = (record: TranscriptRecord): string[] => blocksOf(record)
  .filter((block: ContentBlock) => block?.type === "tool_use" && block.name === "Bash")
  .map((block: ContentBlock) => (typeof block.input?.command === "string" ? block.input.command : ""));

/**
 * One message per `message.id` (the API message is written once per content block), in order: its usage is the last block's, and its tools are every block's.
 * @param records the transcript records, in order
 */
export function messagesOf(records: Rec[]): Message[] {
  const byId: Map<string, Message> = new Map();
  for (const [position, { record, at }] of records.entries()) {
    const id = record?.type === "assistant" ? record.message?.id : null;
    if (id && record.message?.usage) byId.set(id, messageWithRecord(byId.get(id), { record, at, position }));
  }
  return byId.values().toArray();
}

function messageWithRecord(seen: Message | undefined, { record, at, position }: PositionedRecord): Message {
  return {
    id: String(record.message?.id), first: seen?.first ?? position, last: position, thread: record.isSidechain === true ? "side" : "main",
    tools: [...(seen?.tools ?? []), ...toolNamesOf(record)], commands: [...(seen?.commands ?? []), ...bashCommandsOf(record)], cacheRead: tokensOf(record.message?.usage).cacheRead, at,
  };
}

/**
 * The seat a transcript belongs to: the name in its first order, as the store reads it.
 * @param text the transcript's text
 */
export function sessionOfTranscript(text: string): string | null {
  const { records } = readRecords(text);
  const order = records.find(({ record }) => isWake(record) && sessionOf(String(record.message?.content)) !== null);
  return order ? sessionOf(String(order.record.message?.content)) : null;
}
