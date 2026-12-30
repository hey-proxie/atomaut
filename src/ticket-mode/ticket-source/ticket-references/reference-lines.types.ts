/** A closing word read anywhere in a body, the line it is on, and the ticket keys it names, as written. */
export type ClosingMention = Readonly<{ line: string; names: readonly string[] }>;
