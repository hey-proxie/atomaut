/** What a command printed and exited with: its status (null when it did not exit) and its error text. */
export type CommandAnswer = { status: number | null; stderr: string };
