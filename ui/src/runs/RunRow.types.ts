import type { PullRef } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { AutoAnswerLine, RowContext, RunEntry, Ticks } from "./index.types.ts";

/** The props of a part of one run: the run it draws. */
export type EntryProps = Readonly<{ entry: RunEntry }>;

/** The props of a part of one run that needs the page's context: the run and the row's context. */
export type EntryContextProps = Readonly<{ entry: RunEntry; context: RowContext }>;

/** The props of a part of one run that is drawn in a status: the run and its shown status. */
export type EntryStatusProps = Readonly<{ entry: RunEntry; status: RunStatus }>;

/** The props of a part of one run that is counted from the time now: the run and the time. */
export type EntryNowProps = Readonly<{ entry: RunEntry; now: number }>;

/** The props of the main column of a run: the run, the row's context, and its shown status. */
export type RunMainProps = Readonly<{ entry: RunEntry; context: RowContext; status: RunStatus }>;

/** The props of a run's tick box: the run, the row's context, and the page's ticks. */
export type TickProps = Readonly<{ entry: RunEntry; context: RowContext; ticks: Ticks }>;

/** The props of a run's automatic answer sources: the sources the answer cites. */
export type AutoSourcesProps = Readonly<{ sources: AutoAnswerLine["sources"] }>;

/** The props of a pull request pill: the pull request it shows. */
export type PullPillProps = Readonly<{ pull: PullRef }>;

/** The props of a pull request link: its address, the pull request, its label and its title. */
export type PullLinkProps = Readonly<{ href: string; pull: PullRef; label: string; title: string }>;
