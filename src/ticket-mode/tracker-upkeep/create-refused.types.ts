import type { BoardSignal } from "../board-signals/store.ts";

/** The signals a board wrote, as a test reads them. */
export type SignalsFile = { signals: readonly BoardSignal[] };

/** A tracker or queue answer that refused, with the reason. */
export type ErrorBody = { error: string };

/** A tracker answer that filed a ticket, with its key. */
export type KeyBody = { key: string };

/** The title a ticket is filed with. */
export type TitleInput = { title: string };

/** The note a refusal is recorded with. */
export type NoteInput = { note: string };
