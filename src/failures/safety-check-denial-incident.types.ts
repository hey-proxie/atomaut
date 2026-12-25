/** What the denied command looked like, as the brief's rules name them (`engineer.md`, "Removal commands the safety check cannot read"). */
export type DenialShape = "nested-shell-c" | "node-e-rm" | "variable-target" | "other";

/** One session's denials on one UTC day: `shape` is the FIRST denial's, `denials` how many there were. */
export type SafetyCheckDenialIncident = { cwdDir: string, session: string, day: string, shape: DenialShape, denials: number, ref: string };

/** What the live read holds: the incidents, and how many transcripts it could not read (unknown, never counted as clean). */
export type SafetyCheckDenialReading = { incidents: SafetyCheckDenialIncident[], unreadable: number };

/** One block of a transcript line's message content, as far as the denial read looks at it. */
export type Block = { type?: unknown, id?: unknown, tool_use_id?: unknown, input?: { command?: unknown }, content?: unknown };

/** The inputs of {@link safetyCheckDenials}: the transcript's text, its file path, and the earliest time a denial may have. */
export type SafetyCheckDenialInput = { text: string, file?: string, since?: number };

/** The days a transcript's denials are collected into: each day's incident and the latest denial's timestamp. */
export type DenialDays = Map<string, SafetyCheckDenialIncident & { latest: number; }>;

/** What a transcript's denials are collected against: the commands its tool_use blocks named, the file's own dir and session, and the days seen so far. */
export type DenialCollect = { commands: Map<string, string>; fileDir: string; fileSession: string; days: DenialDays; };

/** A denial's key and the pieces of it, with the denial's timestamp. */
export type DenialKey = { key: string; cwdDir: string; session: string; day: string; at: number; };

/** The counts, denials, unreadable transcripts and first refs of a safety-check reading, as the daily pass prints them. */
export type SafetyCheckDenialSummary = { count: number, denials: number, unreadable: number, first: string[] };

/** One command a session was denied, with the shape the denial read must give it. */
export type DeniedFixture = { session: string, shape: string, command: string };

/** The optional transcript path and window start of a test's denial read. */
export type TranscriptWindow = { file?: string, since?: number };

/** A transcript file the read fixture writes, with the time its modification reads. */
export type TranscriptFile = { project: string; name: string; text: string; mtime: number };

/** A check run against a temporary directory the test made for itself. */
export type TemporaryDirectoryCheck = (directory: string) => void;
