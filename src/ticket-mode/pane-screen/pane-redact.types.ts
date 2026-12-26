/** A pattern of text that must not leave the host. */
export type LeakPattern = Readonly<{ name: string; pattern: RegExp }>;

/** One text that was redacted from a pane. */
export type Redaction = Readonly<{ name: string; count: number }>;

/** A pane's text with its redactions. */
export type Redacted = Readonly<{ text: string; redactions: readonly Redaction[] }>;

/** The field of an error that names the project declaration. */
export type ErrorField = { field?: unknown };
