import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { ConfigView, QueueView } from "../api/types.ts";
import type { Pool } from "../settings/live-controls/use-pool.types.ts";
import type { PageState } from "./RunsPage.tsx";

/** The props of the Runs page and its content: the status the rail chose, or null for all runs. */
export type RunsPageProps = Readonly<{ filter: RunStatus | null }>;

/** The props of the page's header: the count line, and whether the queue is still read. */
export type HeaderProps = Readonly<{ count: string | null; loading: boolean }>;

/** The props of the parts of the page that draw a queue read: the queue and the page's state. */
export type PageDataProps = Readonly<{ data: QueueView; page: PageState }>;

/** How many rows the page draws, and the call that draws 50 more. */
export type PageLimit = Readonly<{ limit: number; more: () => void }>;

/** The props of the lists below the runs: the queue, and whether the rows can not be pressed. */
export type ListsProps = Readonly<{ queue: QueueView; disabled: boolean }>;

/** The props of the panel of a queue with no run: the queue, the worker pool, whether the buttons are off, and the reviewer the config names. */
export type NoRunsProps = Readonly<{ queue: QueueView; pool: Pool; disabled: boolean; reviewer: ConfigView["reviewer"] | undefined }>;
