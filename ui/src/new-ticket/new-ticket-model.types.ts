import type { Placement } from "../../../src/ticket-mode/run-filing/writer-placement.types.ts";

/** The form as the dialog holds it. A Manual choice left on "Not set" is "", which sends nothing, so the writer chooses it. */
export type NewTicketForm = Readonly<{
  request: string;
  mode: "quick" | "grill";
  placement: Placement;
  project: string;
  repo: string;
  goal: string;
  priority: string;
  parent: string;
  /** What happens to the tickets once the writer has filed them (A11-420): they wait in the backlog, or the board queues them. */
  after: AfterWriting;
}>;

/** The "After writing" choice (A11-420). */
export type AfterWriting = "backlog" | "queue";

/** A choice in a select of the Manual grid: its value and the words it shows. */
export type Option = Readonly<{ value: string; label: string }>;

/** What the Manual selects offer besides "Not set". */
export type ManualOptions = Readonly<{ projects: readonly string[]; repos: readonly string[]; goals: readonly string[]; priorities: readonly Option[] }>;

/** The writer pill's words: its model and effort, where to change them, and how it is named to a screen reader. */
export type WriterPillWords = Readonly<{ model: string; effort: string; title: string; label: string }>;

/** The Queue pill's words: the queue choice, where to change it, and how it is named to a screen reader. */
export type QueuePillWords = Readonly<{ choice: string; title: string; label: string }>;

/** A queue choice: its model, its effort, and whether its tickets are planned first. */
export type QueueChoice = Readonly<{ model: string; effort: string; plan: boolean }>;
