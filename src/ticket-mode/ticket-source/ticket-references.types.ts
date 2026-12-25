/** What a pull request's body declares of its ticket: that it leaves `remains` to do, or that it completes the ticket. */
export type Declaration = Readonly<{ kind: "partial"; remains: string } | { kind: "closes" }>;

/** A closing word read anywhere in a body, the line it is on, and the ticket keys it names, as written. */
export type ClosingMention = Readonly<{ line: string; names: readonly string[] }>;

/** One `Closes` or `Refs` line of a body: its verb, the first word after the verb, the ticket keys or pull request numbers its words name, and the reason after a dash. */
export type LineReference = { verb: string; first: string; names: string[]; reason: string };

/** The verdict on a pull request's `closes` report: whether it is ok, and the lines to print. */
export type CloseReport = { ok: boolean; lines: string[] };
