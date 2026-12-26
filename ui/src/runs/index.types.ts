import type { QueueView, RunAction, ConfigView } from "../api/types.ts";
import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";

/** A run as the queue API sends it. */
export type RunEntry = QueueView["entries"][number];

/** The ticks of a machine with a publisher: the keys ticked for Publish, and the press that ticks or unticks one. */
export type Ticks = Readonly<{ picked: readonly string[]; toggle: (key: string) => void }>;

/** What a row needs of the page: the queue it is a row of, the machine's publisher, the time, and what the row's buttons do. */
export type RowContext = Readonly<{
  queue: QueueView;
  publisher: NoteContext["publisher"];
  now: number;
  busy: ReadonlySet<string>;
  /** True while the instance cannot be reached: the rows are the last known ones, and nothing on them is pressed. */
  disabled: boolean;
  press: (entry: RunEntry, verb: RunAction) => void;
  /** The tick column, drawn only on a machine with a publisher: null draws none, as the boards of a machine without one. */
  ticks: Ticks | null;
}>;

/** One of the rail's four section heads: its label and the statuses it lists. */
export type RailSection = Readonly<{ label: string; statuses: readonly RunStatus[] }>;

/** One status of the rail: its words, how many runs have it, and whether it is the one chosen. */
export type RailItem = Readonly<{ status: RunStatus; label: string; count: number }>;

/** The rail: every run, and the sections of statuses under their heads. */
export type Rail = Readonly<{ all: number; heads: readonly Readonly<{ label: string; items: readonly RailItem[] }>[] }>;

/** A group of the list: its heading, how many runs the filter puts in it, and its runs. */
export type RunGroup = Readonly<{ id: string; label: string; count: number; runs: readonly RunEntry[] }>;

/** What one page of the list draws: the groups cut to `limit` rows, the rows drawn, and how many runs the filter shows. A group's count is its runs under the filter, not its rows drawn. */
export type Paged = Readonly<{ groups: readonly RunGroup[]; shown: number; total: number }>;

/** The phase a run is in, as far as holding a worker slot goes. */
export type PhaseOf = Readonly<{ phase: string }>;

/** One square of the pool bar: filled for a run holding a slot, in the planning colour for a Planning run and the In progress colour otherwise (a Waiting run holds its slot too, A11-272), else empty. */
export type Slot = "planning" | "working" | "free";

/** The pool bar's squares, how many runs hold a slot, and the words that say how many are busy. */
export type PoolOf = Readonly<{ slots: readonly Slot[]; busy: number; text: string }>;

/** Whether workers are started or paused, as the queue says it: only an explicit `paused: false` is started. */
export type Workers = "started" | "paused";

/** What the pool bar says of the workers: its title, what happens to queued tickets, and the button that changes it. */
export type WorkerWords = Readonly<{ title: string; note: string; button: string }>;

/** The two timing lines of a row: the run's timing, and when it started, if it has (left out for a run still queued). */
export type TimingLines = Readonly<{ timing: string; started?: string }>;

/** What a row's note needs of the page besides the run: the whole queue, and the terminal and publisher the machine names. */
export type NoteContext = Readonly<{ queue: QueueView; publisher: ConfigView["publisher"] | undefined; now?: number }>;

/** A run's CI line as its card draws it apart from the note (A11-261): the words, and the tone they take, `warn` (amber) once the ticket is over its budget or the run is held for it, and `plain` before. */
export type CiLine = Readonly<{ text: string; tone: "plain" | "warn" }>;

/** The line of a run's card that shows its automatic answer (A11-438): what it says, the sources it cites, and whether a person overruled it. */
export type AutoAnswerLine = Readonly<{ text: string; sources: readonly Readonly<{ label: string; href: string }>[]; overruled: boolean }>;
