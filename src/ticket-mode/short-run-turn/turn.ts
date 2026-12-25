// @ts-check
/**
 * Whose turn the next free slot is (HEY-284): the queued SHORT RUNS, in order, with what holds each one and whether it is due. A short run is a new-ticket run, an After-merge check run, the publish run, or the deciding agent's round of a
 * stand-off. PURE.
 *
 * TICKET RUNS CHOSE FIRST, so a short run started only when no ticket run was ready: on 2026-12-22 three new-ticket requests waited while ticket runs started beside them. A due short run now starts before the ticket runs choose
 * (`pool-start.ts`'s `fill`). A person's request is due at once, and any other run once it has waited {@link DUE_AFTER_MS}. A held run is never due.
 */
import { isCheckRun } from "../after-merge/verify.ts";
import { waitNote } from "../board-view/pull-status-and-notes.ts";
import { stepPausedLine } from "../board-view/step-stack.ts";
import { loginSentence } from "../claude-account/claude-login.ts";
import { isDecidingRound, writerRole } from "./roles.ts";
import { allowanceHolds, walkStarts, writerToStart } from "../queue-store/queue.ts";
import type { Entry, PublishRun, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { startReadHold } from "../queue/start-reads.ts";
import { repositoryHoldReason } from "../repo-holds/holds.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** How long a short run that no person asked for waits before it takes the next free slot ahead of the ticket runs. */
export const DUE_AFTER_MS = 5 * 60_000;

/** What holds a short run on a paused board. */
export const PAUSED_HOLD = "the board is paused";

/**
 * A queued short run: its kind, what it is called (the name the host read gives its wait, but for a deciding round, whose wait is under its ticket's key), its run id (a ticket's key for a deciding round), the ticket it is for when it has one,
 * when it was queued, who asked (`person`, an agent's name, or `board`), what holds it (null when nothing does) and whether it is due.
 */
export type ShortRunTurn = Readonly<{ kind: "writer" | "check" | "publish" | "decide"; name: string; id: string; key?: string; queuedAt: number; by: string; hold: string | null; due: boolean }>;

/** What the wait of a run of the board's own is called: the publish run, or the `role` run `id`. PURE. */
export const boardRunLabel = (role: string, id?: string): string => (id === undefined ? `the ${role} run` : `the ${role} run ${id}`);

/** A ticket's key, as a run's `writer-request.json` records who asked. */
const TICKET_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

/** A short run before its place is worked out: {@link ShortRunTurn} without whether it is due. */
type Waiting = Omit<ShortRunTurn, "due">;

/** The queued short runs of `queue` at `now`, in the order they are offered a free slot: a person's requests, then the runs that have waited {@link DUE_AFTER_MS}, then the rest, each oldest first. PURE. */
export function shortRunTurns(queue: Queue, now: number): ShortRunTurn[] {
  const rank = ({ by, queuedAt }: Waiting): number => {
    if (by === "person") return 0;
    return now - queuedAt >= DUE_AFTER_MS ? 1 : 2;
  };
  const waiting = [...publishWaiting(queue.publish), ...writersWaiting(queue, now), ...decidingWaiting(queue, now)];
  return waiting.sort((a, b) => rank(a) - rank(b) || a.queuedAt - b.queuedAt).map((run) => ({ ...run, due: run.hold === null && rank(run) < 2 }));
}

/** The `publish` run when it is queued. Only the Publish button queues one, so it is a person's. PURE. */
function publishWaiting(publish: PublishRun | undefined): Waiting[] {
  if (publish?.phase !== "queued") return [];
  return [{ kind: "publish", name: boardRunLabel("publish"), id: publish.id, queuedAt: publish.queuedAt, by: "person", hold: null }];
}

/** The queued new-ticket and check runs of `queue` at `now`. PURE. */
function writersWaiting(queue: Queue, now: number): Waiting[] {
  return (queue.writers ?? []).filter(({ phase }) => phase === "queued").map((run) => {
    const key = ticketOf(run);
    return { kind: isCheckRun(run.mode) ? "check" : "writer", name: boardRunLabel(writerRole(run), run.id), id: run.id, ...(key === undefined ? {} : { key }), queuedAt: run.queuedAt,
      by: isPersons(run) ? "person" : run.agent ?? "board", hold: writerHold(queue, run, now) };
  });
}

/** Whether a person asked for `run`: a Grill, or a quick request that no agent, no team sweep and no retry of the board's made. PURE. */
function isPersons(run: WriterRun): boolean {
  if (run.mode === "grill") return true;
  return run.mode === "quick" && run.agent === undefined && run.team === undefined && run.retryOf === undefined;
}

/** The ticket a run is for: the `ticket` it grills, the one whose check of `checks` its `mode` verifies, or the `agent` that is the ticket whose run asked for it. PURE. */
function ticketOf({ ticket, mode, checks, agent }: WriterRun): string | undefined {
  if (ticket !== undefined) return ticket;
  if (mode === "verify") return checks?.[0]?.split("#")[0];
  return agent !== undefined && TICKET_KEY.test(agent) ? agent : undefined;
}

/** What holds `run` on `queue` at `now`, asked of {@link writerToStart} about that run alone, with no limit on slots; null when nothing does. PURE. */
function writerHold(queue: Queue, run: WriterRun, now: number): string | null {
  return writerToStart({ ...queue, writers: [run], max: Number.POSITIVE_INFINITY }, now) === undefined ? boardHold(queue, now) : null;
}

/** What holds starts across the board of `queue` at `now`: its pause, the spent Claude allowance or the host's expired login; null when none does. PURE. */
function boardHold(queue: Queue, now: number): string | null {
  const { paused, allowance, claudeLogin } = queue;
  if (paused) return PAUSED_HOLD;
  if (allowance !== undefined && allowanceHolds(queue, now)) return `the Claude allowance is spent until ${new Date(allowance.until).toISOString()}`;
  return claudeLogin === undefined ? null : loginSentence(claudeLogin.host);
}

/** The queued deciding rounds of `queue` at `now`. PURE. */
function decidingWaiting(queue: Queue, now: number): Waiting[] {
  return queue.entries.filter((entry) => entry.phase === "queued" && isDecidingRound(entry)).map((entry) => {
    const { key } = entry.ticket;
    const hold = readyDecidingRound(queue, key, now) === null ? boardHold(queue, now) ?? cardHold(queue, entry, now) : null;
    return { kind: "decide", name: `the deciding agent's round of ${key}`, id: key, key, queuedAt: entry.queuedAt, by: "board", hold };
  });
}

/**
 * The queued deciding round of ticket `key` as it starts now, with the run it stacks on when it overlaps one, or null when something of `queue` holds it at `now`: what {@link walkStarts} says of it alone, with no limit on slots, and the pause,
 * which a walk does not ask. The host's load and room are not asked here. PURE.
 */
export function readyDecidingRound(queue: Queue, key: string, now: number): Entry | null {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (queue.paused || entry === undefined) return null;
  const { walked, stacks } = walkStarts(queue, { free: Number.POSITIVE_INFINITY, now, fits: (each) => each === entry });
  if (!walked.includes(entry)) return null;
  return stacks.has(key) ? { ...entry, overlapStack: stacks.get(key) } : entry;
}

/** What holds the queued `entry` of `queue` at `now` for a reason of its own, in the words its card uses. A wait for room on the host is left out, since the host read says it. PURE. */
function cardHold(queue: Queue, entry: Entry, now: number): string {
  return startReadHold(entry, now) ?? repositoryHoldReason(entry, queue) ?? waitNote(withoutKeys(entry, "fitWait"), queue.entries) ?? stepPausedLine(entry) ?? "another run holds the files it works on";
}
