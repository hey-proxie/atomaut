/**
 * How long the tool call that precedes a message ran.
 */

import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import { doesHoldToolResult } from "./message-records.ts";

/**
 * How long the tool call that precedes the message at `first` ran: from `startedAt`, the last block of the message that made the call, to the latest tool result before this
 * message (parallel calls answer one by one). `null` when the records before the message are not tool results: a user record that is anything else (an order, a prompt) means
 * no tool ran, and nothing known about `startedAt` means nobody can say when it began. Records of other kinds (attachments, titles) are the harness's and are stepped over.
 * @param records the records before the message, among which the tool results that answered the call sit
 * @param first position of the message's first block
 * @param startedAt the last block of the message that made the call, or null when nothing is known about when it began
 */
export function toolMsBefore(records: Rec[], first: number, startedAt: number | null): number | null {
  const answers = userRecordsBefore(records, first);
  if (answers.some(({ record }) => !doesHoldToolResult(record))) return null;
  const times = answers.map(({ at }) => at).filter((at) => !Number.isNaN(at));
  return startedAt === null || times.length === 0 ? null : Math.max(0, Math.max(...times) - startedAt);
}

/** The user records of `records` between position `first` and the assistant record before it. */
function userRecordsBefore(records: Rec[], first: number): Rec[] {
  const users: Rec[] = [];
  for (let position = first - 1; position >= 0 && records[position].record?.type !== "assistant"; position--) {
    if (records[position].record?.type === "user") users.push(records[position]);
  }
  return users;
}
