// @ts-check
import type { CheckRecord } from "../after-merge/checks.ts";
import type { ViewTicket } from "../board-view/view-types-and-filters.types.ts";

/** The choice of the grill in a request: whether it is a grill run. */
export type GrillChoice = { grill: boolean };

/** Whether a new-ticket request may be started, and the reason it may not, if it may not. */
export type WriterStartState = Readonly<{ enabled: boolean; reason: string | null }>;

/** A ticket as the goal names are read from it: with its labels, each with its group, when it has any. */
export type LabelledViewTicket = ViewTicket & Readonly<{ labels?: readonly Readonly<{ name: string; group: string | null }>[] }>;

/** What can be done with a new-ticket run on the board: it can be stopped, dismissed, or its terminal opened. */
export type WriterRunActions = Readonly<{ stop: boolean; dismiss: boolean; terminal: boolean }>;

/** A pull request that no board entry lists, with its label and its text. */
export type UnlistedPull = { url: string; label: string; text: string };

/** A check's need: the capability it needs, the request made for it, and where it was routed, when they are known. */
export type NeedsView = Readonly<{ capability: string; request?: string; routedTo?: string }>;

/** The work a check waits on, and where its ticket stands. */
export type WorkView = Readonly<{ title: string; request?: string; tickets?: readonly string[]; doneBy?: string }>;

/** An instance the header's switcher offers: its connection's name, and how it is reached. */
export type ViewConnection = Readonly<{ name: string; kind: "local" | "ssh" | "https" }>;

/** The request form's values, as the page holds them: text, the chosen mode, and the optional choices, empty when none. */
export type WriterFormValues = Readonly<{ request: string; mode: string; placement?: string; project?: string; repo?: string; goal?: string; priority?: string; parent?: string }>;

/** A ticket a new-ticket run made, as the board shows it: its key, its address when the tracker has it, and whether Pick lists it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker gives null for a ticket in no project, and pool-board-runs.ts leaves it out of a ticket it could not read
export type WriterTicketView = Readonly<{ key: string; url: string | null; inPick: boolean | null; title?: string; priority?: number; project?: string | null }>;

/** A new-ticket run's view on the board: its request, its phase, and the tickets it made. */
export type WriterRunView = Readonly<{
  id: string; request: string; mode: "quick" | "grill"; placement: "auto" | "manual"; phase: string; status: string; form: Readonly<Record<string, string>>; model?: string; effort?: string;
  workspace?: string; pane?: string; failure?: string; tickets: readonly WriterTicketView[];
}>;

/**
 * A row of the board's "After-merge checks" list: a check that waits on the person, or a failed one the person closed whose follow-up is undecided, with its ticket (and the ticket's address when it has
 * one), the line, who the line names (who runs it, `runnerPhrase`, when it names no one), the runner (always the person's: the org's checks are on their ticket's Run detail), when it was listed, a failed check's pre-filled follow-up request,
 * the label of the escalation item the check is on, whether it is overdue, while the person has parked it, the day it comes back and why it waits, and `parkable` when this board takes a park of it (an older board sends none).
 */
export type AfterMergeCheck = Pick<CheckRecord, "id" | "key" | "url" | "line" | "runner" | "listedAt" | "state" | "result">
  & Readonly<{ owner: string; followUpText: string | null; needsYou: string | null; overdue: boolean; parked?: Readonly<{ until: string; why: string }>; parkable?: boolean }>;

/**
 * One of a ticket's After-merge checks as its Run detail shows it: the line, who runs it (the board, a verifier run or a person), where it stands, the evidence or reason it closed with and who closed it, what the board
 * watches for and until when, why no run holds it, why the board handed it to an agent, and how a failure was followed up (the writer request, or null for none; absent while undecided).
 */
export type TicketCheck = Pick<CheckRecord, "id" | "line" | "runner" | "state" | "result" | "closedBy" | "closedAt" | "listedAt" | "handedOff" | "followUp" | "dueAt" | "waitingFor"> & Readonly<{ watching: string | null; windowEnds: number | null; needs?: Readonly<{ capability: string; request?: string; routedTo?: string }>; work?: WorkView }>;
