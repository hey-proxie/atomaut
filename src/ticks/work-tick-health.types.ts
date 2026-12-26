import type { TickRecordState } from "../work-tick-health/tick-record-state.types.ts";
import type { CostLine } from "../work-tick-health/tick-reading.types.ts";
import type { spawnSync } from "node:child_process";

/** A wake order for the tick's health: the session it goes to, why, what it is about, and the prompt it carries. */
export type TickOrder = { session: string, cause: string, subject: string, discriminator: string, prompt: string, causeKey: string };

/** The start marker a tick leaves while it runs: when it began, its process, and the phase it is in, if it named one. */
export type Marker = { at: number, pid: number | null, unreadable: boolean, phase: string | null, phaseAt: number | null };

/** The standing comment, as the tick reaches it: injected, because this file names no `gh` (`gh-call-ratchet.test.ts`). `find` and `post` answer the comment's id, or `null` when unread. */
export type RecordIo = { find: () => number | null; post: (body: string) => number | null; edit: (id: number, body: string) => void };

/** What recording a slow tick came to: not due, written, or unwritten, so that the next tick retries it. */
export type RecordOutcome = "not-due" | "written" | "unwritten";

/** When a tick began and its process id. */
export type TickStart = { at: number; pid: number; };

/** Where a line of text is written. */
export type TextSink = (text: string) => void;

/** The start marker written with the phase the tick is in, and when that phase began. */
export type PhasedMarker = { at: number; pid: number; phase?: string; phaseAt?: number; };

/** A marker's fields as the file gave them, before the phase is checked. */
export type MarkerFields = { at: number; pid: number; phase: unknown; phaseAt: unknown };

/** The liveness check of a marker's process, which the process table answers by default. */
export type LivenessSources = { alive?: (pid: number) => boolean; };

/** What the standing row is found or created from: the declaration's text, the record's state, the state file, and how to create a row. */
export type StandingRowOptions = { declarationText: string; state: TickRecordState; statePath: string; create: (repository: string) => number };

/** The repository and the number of the standing row. */
export type StandingRow = { repo: string; issue: number };

/** A refusal, with the reason it was given. */
export type Refusal = { refusal: string };

/** The repository a standing row is created in, and the function that creates it. */
export type StandingRowCreate = { repo: string; create: (repository: string) => number };

/** The state file, the record's state, and the standing row's number and repository, to keep once it is created. */
export type KeptStandingRow = { statePath: string; state: TickRecordState; issue: number; repo: string };

/** The repository and the number of the standing row, or null when there is none yet. */
export type TickRecordTarget = { repo: string; issue: number | null };

/** What a slow tick's record is made from: the tick's cost line, the cost file, the time, the limit, the state file, the standing comment, and where a line is said. */
export type RecordSlowTickOptions = { line: CostLine | null; costText: string; now: number; thresholdSeconds?: number; costPath: string; statePath: string; io: RecordIo | { refusal: string } | (() => RecordIo | { refusal: string }); say?: (text: string) => void };

/** What a record that is owed is written with: the state, the tick's cost line, the cost file, the time, the limit, the paths, the standing comment, and where a line is said. */
export type RecordOwedOptions = { state: TickRecordState; line: CostLine | null; costText: string; now: number; thresholdSeconds: number; costPath: string; statePath: string; io: RecordIo | { refusal: string } | (() => RecordIo | { refusal: string }); say: (text: string) => void };

/** What the record is written with: the standing comment, the state, the tick's cost line, the cost file, the time, the limit, the paths, and where a line is said. */
export type WriteOrRefuseOptions = { target: RecordIo; state: TickRecordState; line: CostLine | null; costText: string; now: number; thresholdSeconds: number; costPath: string; statePath: string; say: (text: string) => void };

/** What a refused record is said with: the state file, the time, the state, the reason, whether the cached comment id is forgotten, and where a line is said. */
export type RefuseRecordOptions = { statePath: string; now: number; state: TickRecordState; why: string; forgetId: boolean; say: (text: string) => void };

/** What the record's body is written with: the standing comment, the body, the cached comment id, the state file, the time, and where a line is said. */
export type WriteRecordOptions = { target: RecordIo; body: string; cachedId: number | null; statePath: string; now: number; say: (text: string) => void };

/** What the record's state is written with: the state file, the state, where a line is said, and what the line says after the reason. */
export type StateOrSayOptions = { statePath: string; state: TickRecordState; say: (text: string) => void; after: string };

/** What the standing comment is saved with: the comment's reads and writes, the body, and the cached comment id. */
export type SaveRecordOptions = { target: RecordIo; body: string; cachedId: number | null };

/** Where the record is read from: the instant the window ends, the limit, and the cost file's path. */
export type TickRecordWhere = { now: number; thresholdSeconds?: number; costPath: string; };

/** When the tick that read the marker began, and where the cost lines are. */
export type KilledTickWhere = { foundAt: number; costPath: string; };

/** How the orders reach wake: the node binary, its arguments, and the spawn and the output, both injectable. */
export type WakeDelivery = { node: string; args: string[]; spawn?: typeof spawnSync; say?: (text: string) => void; };

/** What a record sink answers: the id `find` gives, the id `post` gives, and the call that throws like a refused gh. */
export type RecordSinkOptions = { found?: number | null; fail?: "find" | "post" | "edit" | null };

/** What a recorded tick is made from: the tick's own cost line, the record sink or a refusal, and the tick's clock. */
export type RecordingOptions = { dir: string; line: CostLine | null; io: RecordIo | Refusal; now?: number };

/** The options a wake command is run with: the orders it is given on its stdin, as text. */
export type WakeCall = { input: string };
