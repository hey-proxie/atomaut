/** One file of a consumer repository's default branch: its text, or `null` when it could not be READ (missing, unreadable, or the call failed). */
export type ConsumerFileReader = (repository: string, path: string) => string | null;

/** Whether the consumer's declarations hold, and what was said about them */
export type ConsumerDeclarationReport =
  | { ok: true, note: string | null }
  | { ok: false, reasons: string[] };

/** What the fourth direction prints, and the exit code it returns */
export type ConsumerDeclarationVerdict = { exit: 0 | 1; lines: string[]; };

/** The acceptance text as it was read, and the line that names where it came from */
export type ConsumerTextRead = { text: string | null; named: string; };

/** The result of parsing a consumer file as JSON: its value when it parsed */
export type ConsumerJsonRead = { parsed: true, value: unknown } | { parsed: false };

/** Reads the acceptance text, with the line that names its source */
export type ConsumerTextReader = () => ConsumerTextRead;
