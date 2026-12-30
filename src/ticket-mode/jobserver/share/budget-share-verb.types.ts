import type { ShareAnswer } from "../index.types.ts";

/** What `budget share` is asked: the items `running` a command has under way, and the most `jobs` it can use from now on. */
export type ShareRequest = Readonly<{ running: number; jobs?: number }>;

/** A board answer that grants the share: the `ok` one of the answers to a share. */
export type GrantedShare = Extract<ShareAnswer, { ok: true }>;
