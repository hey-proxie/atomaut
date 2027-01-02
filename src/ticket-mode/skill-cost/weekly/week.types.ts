import type { Parts } from "../skill-cost.types.ts";

/** One session as it was last measured: its files' sizes and times then, each skill's parts, and what of it could not be read. */
export type KeptSession = { signature: string; skills: ReadonlyMap<string, Parts>; unread: string[] };

/** One session of a read: its figures, and the reasons it could not all be read that no earlier read gave. */
export type ReadSession = { file: string; measured: KeptSession; newlyUnread: string[] };

/** The measured sessions by their transcript's path. */
export type KeptSessions = ReadonlyMap<string, KeptSession>;

/** The transcripts folder, the time from which a changed session is read, and what an earlier read measured. */
export type WeekAsk = Readonly<{ root: string; since: number; kept: KeptSessions }>;

/** One skill over the sessions read: how many used it, and the units of each part. */
export type SkillWeek = { skill: string; sessions: number; parts: Parts };

/** The skills' figures, the sessions to hand to the next read, and why a session could not all be read that no earlier read said. */
export type Week = { skills: SkillWeek[]; kept: KeptSessions; unread: string[] };

/** What a test's made-up turn calls and who answered it. */
export type MadeTurn = { skills?: string[]; model?: string };
