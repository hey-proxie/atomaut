import type { WaitOn } from "../board-view/view-types-and-filters.ts";
import type { CouldHold } from "../jobserver/could-hold.types.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import type { Peaks } from "./peaks.types.ts";
import type { Sample } from "./sample.types.ts";
import type { HostSample } from "./sample.types.ts";
import type { PressureState } from "./state.types.ts";

/** The host as the jobserver last looked at it, with what it holds and has learnt, and how many runs are live (what `board_status` says holds the tokens; admission reads the runs it is given in {@link UnderWay}). */
export type HostView = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; peaks: Peaks; runs?: number; couldHold?: CouldHold }>;

/** What a start is: the role the board starts it as, and the keys its kind's peaks are kept under. */
export type Candidate = Readonly<{ role: string; keys: readonly string[] }>;

/** What a start decided on at `at` will take and a sample read before then does not show. */
export type Claim = Readonly<{ memoryBytes: number; tokens: number; at: number }>;

/** What the board has under way beside what the host's sample shows: its live runs, the claims of the starts since, and whether a reviewer is reviewing. A reviewer's scope says nothing of that: it stands while a finished one waits in its pane (HEY-290). */
export type UnderWay = Readonly<{ runs: number; claims: readonly Claim[]; reviewing?: boolean }>;

/** A start, with what it claims; or why it waits, in full for its card and `brief` for a list, and `on` what of the host. */
export type Admission = Readonly<{ start: true; claim: Omit<Claim, "at"> }> | Readonly<{ wait: string; brief: string; on?: WaitOn }>;

/** What a start needs, and where the figure comes from; `coresMeasured` when its kind's past runs showed what CPU they used. */
export type Need = Readonly<{ memoryBytes: number; tokens: number; coresMeasured: boolean; source: string }>;

/** What is free for a start: its memory and CPU tokens. */
export type Free = Readonly<{ memoryBytes: number; tokens: number }>;

/** A host that can be read. */
export type ReadHost = HostView & Readonly<{ sample: HostSample }>;

/** Where a start stands on the host: what it needs and claims, what is free to it, the CPU tokens free before the reserve is taken off, what it may borrow (null when nothing), and whether it is short work or the idle board's one. */
export type Standing = Readonly<{ need: Need; claim: Free; free: Free; unreservedTokens: number; room: Free | null; short: boolean; idle: boolean }>;

/** What a test sets on a host view; the rest of the view takes its defaults. */
export type ViewOverrides = { sample?: Sample; peaks?: Peaks; ledger?: HostView["ledger"]; state?: HostView["state"] };

/** The host figure a pressed wait is on, when one is named. */
export type PressedWait = { on?: WaitOn };

/** The figure one claim takes, such as its memory or its tokens. */
export type FigureOf = (claim: Claim) => number;
