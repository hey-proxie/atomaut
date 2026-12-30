import type { Line } from "../../decisions/ticket-decisions.types.ts";

/** The lines a heading is looked for in: from `from` up to `to`. */
export type Span = Readonly<{ from: number; to: number }>;

/** A bullet of a part as its text is read: where it starts and ends in the ticket's lines, and the text the bullet holds. */
export type BulletText = { start: number; end: number; text: string };

/** A bullet of a part as it is read, with the indentation its first line has. */
export type Bullet = BulletText & { indent: number };

/** The state of reading a part's bullets: the ticket's lines, the line being read, the bullets read so far, and whether the part has no parts. */
export type BulletRead = { lines: readonly Line[]; at: number; bullets: Bullet[]; partless: boolean };
