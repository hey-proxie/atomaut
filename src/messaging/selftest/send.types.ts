import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { QueuePort } from "../converse.types.ts";
import type { createRecorder } from "./send.ts";

/** One seat as the roster reports it: its label, and its status. */
export type SeatStatus = { label: string; status: string; };

/** Returns the seats and their statuses, or why the roster cannot be read. */
export type SeatRoster = () => SeatStatus[] | Unreadable;

/** The options a self-test send is given, each optional. */
export type SelftestOptions = { env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; queue?: QueuePort; queuePath?: string; agents?: SeatRoster; recorder?: ReturnType<typeof createRecorder>; };

/** A message the recording provider took, with the ref it was given. */
export type RecordedMessage = { messageRef: string; text: string; replyTo?: string; };

/** The parts of a synthetic update: its id, its words, and when it was sent. */
export type SyntheticUpdateParts = { updateId: number; text: string; at: number; };

/** An update in the shape of Telegram's `getUpdates` entry, as the self-test makes one. */
export type SyntheticUpdate = {
  update_id: number;
  message: { message_id: number; from: { id: number; is_bot: boolean; first_name: string }; chat: { id: number; type: string }; date: number; text: string };
};
