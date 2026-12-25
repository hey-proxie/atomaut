/** A ledger line, read as a record: its fields depend on its kind. */
export type Line = Record<string, any>;

/** A misuse found in one ledger line: the half that failed, the message it is about, and a cut excerpt of its text. */
export type Misuse = { half: string; messageRef: string; excerpt: string };

/** What a key's kind says its audience is, or undefined when it says nothing. */
export type AudienceOf = (key: string) => string | undefined;

/** The outcome of one audit pass: what was checked and flagged, what was appended, and why it stopped if it did. */
export type AuditResult = { checked: number; flagged: number; appended: number; refused: string | null; line: string };

/** The files one audit pass reads and writes. */
export type AuditPaths = { ledgerPath: string; failureLogPath: string; cursorPath: string };

/** The clock, the audience lookup and the reporters of one audit pass. */
export type AuditIo = { now: number; audienceOf?: AudienceOf; report?: (line: string) => void; print?: (line: string) => void };

/** A function that reports one line of text. */
export type LineReporter = (line: string) => void;

/** The ledger read for an audit: its lines and the cursor they start at, or the reason it could not be read. */
export type AuditInput = { lines: Line[]; cursor: number | null } | { unreadable: string };

/** The ledger lines the cursor has not seen, and the cursor they start at. */
export type UnseenLines = { lines: Line[]; cursor: number };

/** The paths, the clock and the reporters of one pass. */
export type Pass = Omit<AuditPaths, "ledgerPath"> & Required<AuditIo>;

/** A misuse with the time it was seen, when that is known. */
export type DatedMisuse = { misuse: Misuse; at: number | undefined };

/** A misuse with its time: what `eventOf` turns into a failure entry. */
export type MisuseEntry = { misuse: Misuse; at: number | undefined };

/** The lines that were checked, and the dated misuses they hold. */
export type AuditedLines = { checked: number; misuses: DatedMisuse[] };

/** The audience a kind declares in the configuration, when it has one. */
export type AudienceDeclaration = { audience: string };
