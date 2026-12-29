import type { Ticket, TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { writerPlace } from "../pool/pool-state.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { OpenedPane } from "./index.types.ts";

/** What the texts of a new-ticket run are written from: the pool, the run, its place, what it files with (null for a check run, which files nothing), whether a board files it, the ticket it grills, and the section of label names its brief ends with. */
export type WriterTexts = Readonly<{ ctx: PoolContext; queued: WriterRun; place: ReturnType<typeof writerPlace>; filing: WriterFiling | null; boardFiles: boolean; grilled: Ticket | undefined; labels: string }>;

/** What a new-ticket run files its tickets with: the writer's settings, and the tracker writing it may do. */
export type WriterFiling = Readonly<{ writer: NonNullable<PoolContext["settings"]["writer"]>; writing: TrackerWriting }>;

/** The model and effort a new-ticket run runs on. */
export type WriterAgent = Readonly<{ model: string; effort: string }>;

/** The arguments the files of a new-ticket run are written from: the queued run, where it runs and its model. */
export type WriterFilesOptions = { queued: WriterRun; place: ReturnType<typeof writerPlace>; model: string };

/** What a new-ticket or check run's files are written from, and what it starts with. */
export type WriterLaunch = Readonly<{ place: ReturnType<typeof writerPlace>; model: string; launch: BoardRunLaunch }>;

/** What a run of the board's own starts with, a first time or again: its pane's environment, its name in the log, and the flags after `claude`, which resume `session` when one is given. */
export type BoardRunLaunch = Readonly<{ env: Record<string, string>; what: string; flags: (session?: string) => string[] }>;

/** A new-ticket run that opened, with the pool, the run, its place and the pane it opened in. */
export type MarkWriterOpened = Readonly<{ ctx: PoolContext; queued: WriterRun; place: RunPlace; opened: OpenedPane }>;

/** What a publish run's files are written from (its place, its model, the publisher plugin and the host file's instruction), and what it starts with. */
export type PublishLaunch = Readonly<{ place: RunPlace; model: string; publisher: NonNullable<PoolContext["publisher"]>; instruction: string; launch: BoardRunLaunch }>;
