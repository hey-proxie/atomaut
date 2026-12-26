import type { BoardSignal } from "../ticket-mode/board-signals/store.ts";
import type { FilingsView } from "../ticket-mode/board-filing/route.types.ts";
import type { SessionAsk } from "../ticket-mode/session-asks/session-asks.types.ts";
import type { AttentionLane } from "./attention/lanes.types.ts";
import type { HealthRead, QueueRead } from "./board/board-reads.types.ts";
import type { AttentionKind } from "./needs-attention.ts";

/**
 * One thing to act on: what kind, which ticket (null for the board itself), why in the board's words, since when (ms, or null when the board does not say), and the tool that acts on it or who does. `target` (A11-552) is what a board signal says
 * it is about, a pull request's address or a run's ticket key, which a stall is deduped against and which A11-554 files on. `lane` (HEY-160) is where it is listed: set when a source places an item itself (a group of held filings),
 * and by {@link attentionItems} for every item it answers. `ask` (HEY-282), on a `session-ask` item alone, is the ask as the run declared it: what `answer_session_ask` takes.
 */
export type AttentionItem = Readonly<{ kind: AttentionKind; key: string | null; reason: string; since: number | null; act: string; ask?: string; target?: string; lane?: AttentionLane }>;

/** An item as {@link attentionItems} answers it: in a lane. */
export type LanedItem = AttentionItem & Readonly<{ lane: AttentionLane }>;

/**
 * What the list is worked out from: the board's reads. `health` is null when `/api/health` could not be read: the not-starting check is then skipped, and the list says so. `signals` are the board's own (`/api/board-signals`,
 * A11-533), null when they could not be read, or left out by a caller that does not read them. `filings` are the held filings in groups (HEY-160), which take the place of the signals' held filings; null when they could not be read, or
 * left out by a caller that does not read them, which then lists each as the signal says it.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- check-in-record.ts and read-tools.ts pass null for a failed read, while operator/sweep.ts leaves `filings` out and the attention tests leave both out, since they do not read them
export type AttentionReads = Readonly<{ asks: readonly SessionAsk[]; queue: QueueRead; health: HealthRead | null; signals?: readonly BoardSignal[] | null; filings?: FilingsView | null }>;

export type RunFigures = NonNullable<NonNullable<HealthRead["figures"]>["runs"]>;

/** A stall in starting as its item says it: how long nothing has started (`words`), and why the board has no action for it (`action`). */
export type StartingStall = Readonly<{ words: string; action: string }>;
