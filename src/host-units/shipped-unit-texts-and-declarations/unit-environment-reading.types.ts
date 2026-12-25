/** One `Environment=` assignment that a unit leaves in force: its value, and the logical line it came from. */
export type EnvironmentDeclaration = { value: string; line: string; };

/** The words of one `Environment=` line, with the line they came from. */
export type EnvironmentWords = { words: string[]; line: string };

/** The state of the systemd word scanner: the words read so far, the word being read, the open quote, and the next character. */
export type UnitScan = { words: string[]; word: string | null; quote: string | null; next: number };
