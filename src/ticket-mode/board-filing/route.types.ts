import type { TriageSettings } from "../settings/index.types.ts";
import type { TriageSeen } from "../triage/board/seen/seen.types.ts";
import type { Chain } from "./descent/chains.types.ts";
import type { HeldEntry, HeldGroup } from "./held/held.types.ts";
import type { FilingMarks } from "./held/marks.types.ts";
import type { HeldCounts } from "./into-ticket/into-ticket.types.ts";
import type { Dropped } from "./ledger.types.ts";
import type { FilingState } from "./route/listing.ts";

/** A group of filings as the routes answer it, with the state of its marks: held, released at a time, or dismissed at a time for a reason. */
export type FilingGroupView = HeldGroup & Readonly<{ state: "held" | "released" | "dismissed"; at?: number; reason?: string }>;

/** What `GET /api/filings` answers: the board's clock, the state asked, the groups in it, how many findings wait (HEY-674, absent on an older board), and the chains of parked findings (HEY-324), absent when there is none. `triage` (HEY-675) is answered only when asked with `triage=1`. */
export type FilingsView = Readonly<{ at: number; state: FilingState; groups: readonly FilingGroupView[]; counts?: HeldCounts; chains?: readonly Chain[]; triage?: TriageSeen }>;

/** What an action answers: its sentence in the board's words, and the group it acted on. */
export type FilingActionView = Readonly<{ sentence: string; group: FilingGroupView; groups?: readonly FilingGroupView[] }>;

/** What the routes need of the board: where its state is, its clock, and the keys that are or have been on it. */
export type FilingsBoard = Readonly<{ stateDir: string; now: () => number; onBoard?: () => ReadonlySet<string>; triage?: TriageSettings }>;

/** A request to the routes: its method and path, its JSON and its query. */
export type FilingsRequest = Readonly<{ method: string; path: string; body?: unknown; query?: URLSearchParams }>;

/** What a route answers: a status code, and its JSON body. */
export type Answer = [number, unknown];

/** The JSON body of a request, as the routes read it. */
export type Body = Readonly<Record<string, unknown>>;

/** The held filings of the last pass, the person's marks on them, the filings that still wait (not marked, or released and not taken yet), and what the board dropped itself. */
export type Read = Readonly<{ entries: readonly HeldEntry[]; marks: FilingMarks; held: readonly HeldEntry[]; dropped: Readonly<Record<string, Dropped>> }>;

/** A group that a caller named, and the held id it was named by. */
export type NamedGroup = Readonly<{ id: string; group: HeldGroup }>;

/** The groups a request named, each once. */
export type NamedGroups = Readonly<{ groups: readonly NamedGroup[] }>;

/** The refusal of a request that names something it cannot act on. */
export type Refusal = Readonly<{ refusal: Answer }>;

/** What an action can name that is not held, each a group of its own, and the sentence that refuses an id that names nothing. */
export type Unheld = Readonly<{ items: readonly HeldEntry[]; unknown: (named: string) => string }>;

/** What resolves a named id: the id it names, or the refusal. */
export type Resolved = Readonly<{ id: string }> | Refusal;

/** The id a named filing resolves to. */
export type ResolvedId = Readonly<{ id: string }>;

/** What one action did to a group: the sentence that says it, and the group as it is afterwards. */
export type DoneAction = Readonly<{ sentence: string; group: FilingGroupView }>;

/** A merge: the ids merged, the id or the ticket's key they are merged into, and why the tracker's limit holds that filing, or null. */
export type Merged = Readonly<{ ids: readonly string[]; into: string; limited: string | null }>;

/** The reason the tracker's issue limit holds a filing back, for its id, or null when there is room for it. */
export type LimitHold = (id: string) => string | null;

/** The JSON body of a refusal: the sentence that says why it was refused. */
export type ErrorBody = Readonly<{ error: string }>;

/** What a release can name: the marks as they stand, and the held filings a release may name. */
export type ReleasableIn = Readonly<{ marks: FilingMarks; held: readonly HeldEntry[] }>;
