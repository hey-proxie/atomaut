import type { WatchReader } from "../watch.types.ts";

/** One comment on a request's row, as GitHub gives it. */
export type RowComment = { body: string; createdAt: string; authorAssociation?: string };

/** A request's row: its number, title, link and comments. */
export type RequestRow = { number: number; title: string; url: string; comments?: RowComment[] };

/** One button of a brief's `chairman-options` block. */
export type ChairmanOption = { id: string; label: string };

/** `read` is one placeholder as written, `{{unit:x.state}}`; the step happened when what it reads is, or contains, `expected` */
export type Verify = { read: string; compare: "is" | "contains"; expected: string };

/** One step of a procedure, with the check that shows it happened, when there is one. */
export type Step = { text: string; verify: Verify | null };

/** A procedure brief: its steps, and the line that says what they unblock. */
export type Walk = { steps: Step[]; unblocks: string };

/** The repository and number a request key names. */
export type RequestKeyParts = { repo: string; number: number; };

/** The arguments of `requestEvent`, read from one row. */
export type RequestEventQuery = { repo: string; row: RequestRow; now: number; position?: number; };

/** What `requestEvent` makes of one row: the event, if any, the buttons, the procedure, the act, and why it was refused. */
export type RequestEventReading = { event: Record<string, unknown> | null; options: ChairmanOption[]; walk: Walk | null; act: string | null; problem: string | null; };

/** A brief that is refused, with the words that say why. */
export type BriefRefusal = { refusal: string; };

/** The parts of a brief that were read, when it is not refused. */
export type BriefContents = { options: ChairmanOption[]; problem: string | null; walk: Walk | null; lines: string[]; };

/** A brief's reading: either refused, or read into its parts. */
export type BriefReading = BriefRefusal | BriefContents;

/** The row and the clock of the event a brief becomes. */
export type BriefEventQuery = { repo: string; row: RequestRow; now: number; position: number; };

/** The lines, act, buttons and procedure of a brief that become an event. */
export type BriefEventParts = { lines: string[]; act: string | null; options: ChairmanOption[]; walk: Walk | null; };

/** The procedure check of a brief: its walk, its buttons, and the problem with its steps, if any. */
export type ProcedureCheck = { walk: Walk | null; options: ChairmanOption[]; stepsProblem: string | null; };

/** The lines a brief carries, and the labels it lacks. */
export type BriefLinesReading = { lines: string[]; missing: string[]; };

/** The procedure a brief carries, or why it cannot be read. */
export type WalkReading = { walk: Walk | null; problem: string | null; };

/** The steps a brief lists, or why they cannot be read. */
export type StepsReading = { steps: Step[]; problem: string | null; };

/** What one line of a `Steps:` list does: it is taken, the list ends, or it cannot be read. */
export type StepLineOutcome = "taken" | "end" | { problem: string };

/** The check a `Verify:` line gives, or why it is not one. */
export type VerifyReading = { verify: Verify | null; problem: string | null; };

/** The buttons a brief offers, or why they cannot be read. */
export type OptionsReading = { options: ChairmanOption[]; problem: string | null; };

/** The place of one step in its procedure, and what it asks. */
export type StepPlace = { position: number; total: number; text: string; };

/** Hands out 1, 2, 3 and so on, one per call. */
export type NextNumber = () => number;

/** What one row's brief reading gives back: its event, its options and its problem, each none when absent. */
export type ObservedRow = { events: Record<string, unknown>[]; options: { id: string; label: string; }[]; problems: string[]; };

/** The options of the watch rig: the GitHub reads it runs over and the day it starts on. */
export type WatchRigOptions = { github: WatchReader; startIso?: string; };

/** A message the fake provider sent, as the assertions read it. */
export type SentMessage = { text: string; };

/** A pull the fake code host holds: its number, its rollup and its labels. */
export type PullSpec = [number, unknown[] | undefined, string[]?];

/** Command builders, by operation name, each taking the request and giving the argv it runs. */
export type ArgvBuilders = Record<string, (request: ReadAsk) => string[]>;

/** What an operation of the fake code host is asked, cut to what the builders and the run read. */
export type ReadAsk = { path: string; run: (argv: string[]) => Promise<string> };

/** A row that carries its number. */
export type NumberedRow = { number: number; };

/** One row as a test hands it to be read: its number, its comments, and any other field. */
export type ObservedInput = { number?: number; comments?: unknown[] } & Record<string, unknown>;
