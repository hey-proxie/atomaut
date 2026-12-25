/** The code `bin.ts` exits with, and the line that says why it is not the program's, or null when it is. */
export type ExitVerdict = Readonly<{ code: number; line: string | null }>;
