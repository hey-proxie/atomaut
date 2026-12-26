import type { DiffLine } from "../../../src/ticket-mode/board-view/ticket-change.types.ts";
import type { RunAction, RunEvent, ViewConnection } from "../api/types.ts";
/** The twelve states of the boards that draw a run; loading and run gone are the page's own. */
export type RunBoard = "running" | "needs" | "handback" | "ready" | "publishing" | "published" | "done" | "failed" | "cancelled" | "queued" | "blocked" | "awaiting";

/** What the callout of a run says: the board's title, the backend's strings as paragraphs, and the board's help line where it has one. */
export type Callout = Readonly<{ title: string; paragraphs: readonly string[]; help: string | null }>;

/** The row beneath the callout's words on the Ready, Publishing and Published boards: the publish run's terminal while it posts, the pull request a person merges, the posted message, and what the board says of merging. */
export type MergeRow = Readonly<{ terminalHref: string | null; open: Readonly<{ href: string; label: string }> | null; messageHref: string | null; note: string }>;

/** What the page knows of the machine that decides the merge row: whether it has a publisher, the terminal it names and the instance the links open on. */
export type MergeMachine = Readonly<{ publishes: boolean; terminal: string | null; connection: ViewConnection | null }>;

/** How a header button is coloured: Stop in the danger colours, Dismiss muted, every other verb the default ghost. */
export type ButtonTone = "danger" | "muted" | "default";

/** One button of the header. */
export type HeaderAction = Readonly<{ verb: RunAction; label: string; title: string; tone: ButtonTone }>;

/** How a planned step is marked: the one the worker is on, the ones after it, and the ones it has passed. */
export type StepMark = "now" | "next" | "done";

/** One row of a run's steps: its number, its words, and how it is marked. */
export type StepRow = Readonly<{ n: number; text: string; mark: StepMark }>;

/** How far a run has got: the last step it has passed, and the step it is working on now, if any. */
export type Progress = Readonly<{ passed: number; working: number | undefined }>;

/** The tone of a pull request's state word. */
export type PullTone = "merged" | "approved" | "draft" | "open" | "closed";

/** One pull request of a run as the page lists it: its link, its label, and its state. */
export type PullRow = Readonly<{ url: string; href: string; label: string; detail: string; state: string; tone: PullTone }>;

/** What the Properties list says of a run; a row with no value (`worker`, `tokens`, `version`) is not drawn. */
export type Properties = Readonly<{ repos: string; model: string; plan: string; worker: string | null; tokens: string | null; version: string | null }>;

/** The ticket text a run's planner or live worker was told changed: the board's line and the description as a line diff. */
export type TicketChange = Readonly<{ summary: string; heading: string; lines: readonly DiffLine[] }>;

/** The worker's proposed edit to its ticket: why, then the text the ticket has now beside the title and description it would have. */
export type Proposal = Readonly<{ summary: string; now: string; proposed: string }>;

/** What a run says beside its callout, each only when it has something to say. */
export type Disclosures = Readonly<{
  changed: TicketChange | null;
  learns: readonly Readonly<{ text: string; url: string }>[];
  proposal: Proposal | null;
  /** Every line the Runs row clamps to two, whole: the full text of the row's note. */
  noted: readonly string[];
}>;

/** The pull request a person merges on the Ready board: its link and the label it is drawn with. */
export type ReadyPull = Readonly<{ href: string; label: string }>;

/** When a run started and how long it has been going, as the header and the properties draw them. */
export type RunTimes = Readonly<{ timing: string; started: string }>;

/** The terminal a run's header link opens, and the instance connection the link is made on. */
export type TerminalTarget = Readonly<{ terminal: string | null; connection: ViewConnection | null }>;

/** The part of the queue that carries a run's event log, when the instance sends one. */
export type RunLogHolder = Readonly<{ runLog?: Readonly<Record<string, readonly RunEvent[]>> }>;

/** How a pull request reads on the page: its state word, the tone that colours it, and its detail. */
export type PullStateRow = Readonly<{ state: string; tone: PullTone; detail: string }>;

