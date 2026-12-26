import type { ConfigView, WritersView } from "../../src/api/types.ts";
import type { InstanceAnswers, Stand } from "../fixtures.types.ts";

/** One run the writer lists: a row of `/api/writer`. */
export type Run = WritersView["runs"][number];

/** What the board stand's instance answers beside its tickets, for `/api/writer` and the requests posted to it. */
export type Writing = Readonly<{ runs?: readonly Run[]; config?: Partial<ConfigView>; post?: "accepting" | InstanceAnswers["post"] }>;

/** The writer's runs as a stand holds them: the list `/api/writer` answers with, which a posted request adds to. */
export type WritingView = { runs: Run[] };

/** The Tickets board's stand as a machine that writes tickets: the stand, and the writer's view of its runs. */
export type WritingStand = Stand & Readonly<{ view: WritingView }>;

/** The text, mode and placement of a request posted to the writer. */
export type WriterRequest = Readonly<{ request: string; mode: Run["mode"]; placement: Run["placement"] }>;

/** A serving for the Tickets page: its stand, and whether every instance call is held. */
export type WithWriterServing = Readonly<{ stand?: Stand; hold?: boolean }>;
