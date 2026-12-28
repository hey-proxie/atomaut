import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** An entry whose run sits in a wait, which its `working` note says. */
export type EntryInWait = Entry & Readonly<Required<Pick<Entry, "working">>>;
