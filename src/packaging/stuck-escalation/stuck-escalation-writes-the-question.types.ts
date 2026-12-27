import type { escalateStuck } from "../../wake/merge-queue-wait/stuck-escalation.ts";

/** The memory the tick hands `escalateStuck`, as the fixture may replace any of it. */
export type Memory = NonNullable<Parameters<typeof escalateStuck>[1]>;

/** A label event on the fake row: the event's name, the account that did it, and when. */
export type Event = [string, string, string];

/** A comment the fixture puts on the row: its id, login, creation time and whether it carries the re-ask marker. */
export type Comment = [number, string, string, boolean];

/** What the fake row remembers between ticks: its label events, and its comments with the body each was posted with. */
export type Row = { events: Event[]; comments: { id: number; login: string; at: string; body: string; marked: boolean }[] };

/** What one escalation runs over: the memory, the row, the clock, and which of the two writes is refused. */
export type EscalationFixture = { memory?: Memory; row?: Row; now?: number; failPost?: boolean; failLabel?: boolean };

/** A comment the escalation asked to post on a row, with the row's number and the body. */
export type PostedComment = { row: number; body: string };
