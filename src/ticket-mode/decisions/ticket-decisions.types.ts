/** One line of a description, and whether a code fence holds it (a fence's own opening and closing lines are held). */
export type Line = Readonly<{ text: string; fenced: boolean }>;
