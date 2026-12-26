/** A helper's action that runs and gives its value at once. */
export type SyncAction<T> = () => T;

/** A helper's action that may be async: it gives its value, or a promise of it. */
export type StderrAction<T> = () => Promise<T> | T;

/** What an action gave, and what it wrote to stderr while it ran. */
export type StderrCapture<T> = { result: T; stderr: string };

/** A stderr redirect: what was written so far, and how to put the stream back. */
export type StderrRedirect = { stderr: () => string; restore: () => void };

/** The fake code host's row, with its body, labels, failure switch and board status. */
export type FakeRowOptions = { body: string | null; labels?: string[]; failLabelWrite?: boolean; status?: string };

/** The provider's canned reply: a status, a body, or a thrown failure. */
export type RigReply = { status?: number; body?: unknown; throws?: boolean };

/** The decision rig's options: the triage host, the switch file's text, and the provider's reply. */
export type RigOptions = { triage?: unknown; switches?: string; reply?: RigReply };

/** One call the rig's fetch received: its URL and the text of its body. */
export type FetchCall = { url: string; body: string };

/** The init a fetch call gets, of which only the body is read. */
export type FetchInit = { body?: string };

/** A refusal as the ledger records it: the field it names and the rule it breaks. */
export type RecordedFinding = { field: string; rule: string };

/** Restores the shadow state directory the variable named before it was set. */
export type ShadowStateRestore = () => void;
