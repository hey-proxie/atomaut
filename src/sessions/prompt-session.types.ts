import type { LedgerIo } from "../prompt-session/order-records.types.ts";
import type { Stance } from "../prompt-session/stance-declaration.types.ts";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { OrderClock } from "../ticket-mode/seat-prompt/order-clock.types.ts";
/** The roster herdr lists for the seats, or null when it could not be read. */
export type RosterListing = { label: string; status: string; }[] | null;
/** The allowance read of one seat: why it is out of usage allowance, or null. */
export type AllowanceRead = (label: string) => string | null;
/** What the command's arguments parse into: the stance, the seat and its text. */
export type CommandOrder = { stance: Stance; label: string; text: string; };
/** The stance and the operands the command's arguments parse into. */
export type ParsedArguments = { stance: Stance; rest: string[] };
/** The ledger and the time a test hands promptOrQueue. */
export type LedgerAndClock = { ledger?: LedgerIo; now?: number };
/**
 * Deliver the order if the session is between tasks; if not, queue it for a seat of {@link LIVE_SEATS} and refuse it for any other. Returns the exit code.
 *
 * AN ORDER IS TYPED ONLY INTO A SEAT WITH USAGE ALLOWANCE (HEY-79): one typed during a limit is answered with the limit message and offered to nobody
 * again. A seat that may not be prompted is not asked about its allowance.
 *
 * ONE ORDER, ONE RECORD: an order leaves a queue entry ({@link queueOrLose}) or a direct line
 * ({@link recordDirectDelivery}), never both, and the direct line is written only once the prompt landed.
 *
 * @param {{run: (args: string[]) => string, label: string, text: string, agents: {label: string, status: string}[] | null,
 *          path: string, stance: Stance, sender: string | null, sleep?: (ms: number) => void,
 *          checkout?: CheckoutDependencies, contextRoot?: string, clock?: OrderClock}} order
 *   `live` types it into a working seat of {@link LIVE_SEATS} (HEY-69), `clock` is the seat's last-order record, beside the queue by default (#3440), and `contextRoot` the transcript root it is read against; `sleep` is the clear's settle, passed to {@link clearThenPrompt} (#2546); `checkout` is {@link repointedForReviewer}'s seams
 * @returns {number}
 */
export type PromptOrder = {
        run: (arguments_: string[]) => string; label: string; text: string; agents: RosterListing;
        path: string; stance: Stance; sender: string | null; sleep?: (ms: number) => void;
        checkout?: CheckoutDependencies; contextRoot?: string; clock?: OrderClock;
        /** Type the order into a working seat of {@link LIVE_SEATS}. No command-line flag sets it. */
        live?: boolean;
        /** The herdr session the seat lives in, `org` unless a caller that means this host's seats passes {@link homeSeatSession} (HEY-103). */
        session?: string;
        /** Why a seat is out of usage allowance, or `null`; {@link allowanceRead} by default. */
        allowance?: AllowanceRead;
    };
/** What typingRefusal reads. */
export type TypingRefusalInput = { label: string; agents: PromptOrder["agents"]; typedLive: boolean; allowance: AllowanceRead; };
/** What queueOrLose takes. */
export type QueueOrderInput = { label: string; text: string; why: string; agents: RosterListing; path: string; stance?: Stance; sender: string | null; };
/** What appendOrder takes. */
export type AppendOrderInput = { label: string; text: string; why: string; agents: RosterListing; path: string; stance: Stance; sender: string | null; fyi?: boolean; };
/** The result of queueing an order: the entry it made, or the exit code of a refusal already printed. */
export type QueueWrite = { entry: { id: string; }; } | { code: number; };
/** What writeQueued takes. */
export type WriteQueuedInput = { label: string; text: string; why: string; path: string; sender: string | null; decision: boolean; fyi: boolean; };
/** What queueRefusalOf takes. */
export type QueueRefusalInput = { label: string; text: string; why: string; agents: RosterListing; path: string; decision: boolean; fyi: boolean; };
/** What undeliverable takes. */
export type UndeliverableInput = { label: string; text: string; why: string; fyi: boolean; };
/** What queuedWarning takes. */
export type QueuedWarningInput = { id: string; label: string; why: string; };

/** What holdFyi takes. */
export type HoldFyiInput = { label: string; text: string; agents: RosterListing; path: string; stance: Stance; sender: string | null; };
