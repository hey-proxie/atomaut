/** One section of the queue table: its printed lines, and whether a reading it needed failed, so the table is incomplete. */
export type SectionReading = { lines: string[]; incomplete: boolean; };
