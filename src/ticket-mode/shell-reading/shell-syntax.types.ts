/** A word as read: its value, and whether any of it was quoted or escaped. */
export type Word = Readonly<{ value: string; quoted: boolean }>;
