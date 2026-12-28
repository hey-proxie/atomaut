import type { Ticket, TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { writerPlace } from "../pool/pool-state.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { OpenedPane } from "./index.types.ts";

/** What the texts of a new-ticket run are written from: the pool, the run, the writer's settings, whether it is a check run, its place, the tracker writing it may do, whether a board files it, and the ticket it grills. */
export type WriterTexts = Readonly<{ ctx: PoolContext; queued: WriterRun; writer: PoolContext["settings"]["writer"]; checkRun: boolean; place: ReturnType<typeof writerPlace>; writing: TrackerWriting | null; boardFiles: boolean; grilled: Ticket | undefined }>;

/** The arguments the files of a new-ticket run are written from: the queued run, the writer's settings, and whether it is a check run. */
export type WriterFilesOptions = { queued: WriterRun; writer: PoolContext["settings"]["writer"]; checkRun: boolean };

/** Where a new-ticket run's files are and the command it starts with. */
export type WriterLaunch = { place: ReturnType<typeof writerPlace>; tail: string[] };

/** A new-ticket run that opened, with the pool, the run, its place and the pane it opened in. */
export type MarkWriterOpened = Readonly<{ ctx: PoolContext; queued: WriterRun; place: RunPlace; opened: OpenedPane }>;

/** Where a publish run's files are and the command it starts with. */
export type PublishLaunch = Readonly<{ place: RunPlace; tail: string[] }>;
