/** A value read loosely from fixtures and readers, where the test checks its shape itself. */
export type Any = any;

/** A row of the project board as the milestone and org-health tests build it: any fields, always a number. */
export type BoardRow = Record<string, unknown> & { number: number };

/** One order the org-health tick reports, identified by its subject. */
export type OrderSubject = { subject: string };

/** One order the org-health tick reports, read through its prompt text. */
export type OrderPrompt = { prompt: string };

/** One order the gate prints on stdout as a JSON line, as the org-health process tests read it. */
export type GateStdoutOrder = { session: string; cause: string; subject: string; causeKey: string };

/** One order the org-health tick returns, read through its session, cause, subject, discriminator and prompt. */
export type OrgHealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string };

/** The live-session reads an owner is worked out from: who is running, when each session ended, and what the gate says. */
export type OwnerSessions = { agents: () => string[]; ended: () => Map<string, number>; say: () => void };

/** How one owner reading of a pull request is set up: the open rows the gate read, and the live-session reads. */
export type OwnedOptions = { rows?: unknown[]; io?: OwnerSessions };

/** A ready-row order as `decide` returns it: the cause it is filed under and the row it names. */
export type ReadyRowOrder = { cause: string; subject: string };

/** One row as `offeredByShare` returns it: only its number. */
export type OfferedRow = { number: number };

/** A body that runs once and gives back what it returns. */
export type RunBody<T> = () => T;

/** What a body gave back, with the text it wrote to standard error while it ran. */
export type QuietRun<T> = { value: T; err: string };

/** A capture of standard error: the text gathered so far, and the call that puts the stream back. */
export type StderrCapture = { text: () => string; restore: () => void };

/** A claim that was refused, with the reason it was refused. */
export type RefusedClaim = { reason: string };

/** An order a work-gate tick writes, as the packaging tests read it: the session it is for, its cause, subject, prompt and cause key. */
export type GateOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };

/** One agent as herdr lists it: its label and its status. */
export type ListedSeat = { label: string; status: string };

/** A route or spawn that refused the order, with the reason it gave. */
export type RouteRefusal = { refusal: string };

/** A function that runs with one temporary folder, handed to it by a test helper. */
export type TemporaryDirectoryBody = (directory: string) => void;

/** The options a fake command runs with: the folder it runs in. */
export type CommandOptions = { cwd?: string };
