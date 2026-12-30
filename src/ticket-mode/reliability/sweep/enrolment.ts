// @ts-check
/** module: which tickets the reliability sweep watches, and the figure each is held to */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { BACKFILLED, figureOfDescription, RELIABILITY_LABEL } from "../figures.ts";
import type { WatchesFile } from "../store.types.ts";
import { newWatch } from "../watch.ts";
import type { Watch } from "../watch.types.ts";

const isReliability = (ticket: Pick<Ticket, "labels">): boolean => (ticket.labels ?? []).some(({ name }) => name.toLowerCase() === RELIABILITY_LABEL);

/** How long a held watch is kept after its last reading: it is then dropped, and a ticket closed again is enrolled afresh. */
const HELD_KEPT_MS = 30 * 24 * 60 * 60_000;

/**
 * The file with every ticket on the queue labelled `board-reliability` watched, and the tickets the epic closed before there was a watch held to the figures {@link BACKFILLED} names.
 * @param file the watches file as it is read
 * @param queue the queue whose tickets are enrolled
 * @param now the time the watches are enrolled at
 */
export function enrolled(file: WatchesFile, queue: Queue, now: number): WatchesFile {
  const watches: Record<string, Watch> = Object.fromEntries(Object.entries(file.watches).filter(([, watch]) => watch.state !== "held" || now - (watch.last?.at ?? now) < HELD_KEPT_MS));
  for (const { ticket } of queue.entries) {
    if (isReliability(ticket)) watches[ticket.key] = withTicketsFigure(watches[ticket.key], ticket);
  }
  for (const [key, spec] of Object.entries(BACKFILLED)) {
    const entry = queue.entries.find(({ ticket }) => ticket.key === key)?.ticket;
    watches[key] ??= newWatch({ key, title: entry?.title ?? key, url: entry?.url ?? null, origin: "backfill" }, spec);
  }
  return JSON.stringify(watches) === JSON.stringify(file.watches) ? file : { watches };
}

/**
 * The watch of a ticket as its description now names its figure: a spec, or the reason it has none.
 * @param watch the watch the ticket already has, or undefined when it has none
 * @param ticket the ticket whose description names the figure
 */
function withTicketsFigure(watch: Watch | undefined, ticket: Ticket): Watch {
  const parsed = figureOfDescription(ticket.description);
  const spec = parsed.kind === "figure" ? parsed.spec : null;
  const why = parsed.kind === "refused" ? parsed.why : (parsed.kind === "none" ? "its Done-when has no `Figure:` line" : undefined);
  if (watch === undefined) return newWatch({ key: ticket.key, title: ticket.title, url: ticket.url, origin: "ticket" }, spec, why);
  if (watch.origin === "backfill" || watch.state === "held") return watch;
  const rest = withoutKeys(watch, "why");
  return { ...rest, title: ticket.title, spec, ...(why !== undefined && { why }) };
}
