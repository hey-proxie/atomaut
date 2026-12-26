import type { ConfigView, TicketView } from "../api/types.ts";
import type { PollView } from "../api/use-poll.types.ts";

/** The connection pill: its tone and the words it shows. */
export type Pill = Readonly<{ tone: "connected" | "unreachable" | "updating"; label: string }>;

/** What the Tickets read has beyond its first answer: the scope chosen, the tickets of the scopes read on demand, the scope being read now, and why the last such read failed. */
export type ScopedReads = Readonly<{ scope: string | null; extra: readonly TicketView[]; reading: string | null; refusal: string | null }>;

/** What a later read is judged against: the tickets read, the tickets in the scope, the scope shown, the scope being read, the scope read's refusal and whether either read is kept. */
export type LaterReadSeams = Readonly<{ tickets: PollView<TicketView[]>; data: TicketView[] | null; shown: string; reading: string | null; refusal: string | null; cached: boolean }>;

/** The config read's state, and the tickets read's data when it has any. */
export type ConfigReadingSeams = Readonly<{ state: string; data: unknown }>;

/** The instance's config, or null until it is read, and the Assignee scope shown, for the parents a tree may nest under. */
export type ContextParentsOptions = Readonly<{ config: ConfigView | null; scope: string }>;

/** What a goal entry of the sidebar stands for. The ids are opaque: a label is never mistaken for "All goals" or "(no Goal)". */
export type GoalEntry = Readonly<{ id: string; label: string; count: number }>;

/** How many of the person's own tickets are listed, and the reads made on demand so far, for the sidebar's Projects. */
export type PickerCounts = Readonly<{ mine: number; read: ReadonlySet<string> }>;
