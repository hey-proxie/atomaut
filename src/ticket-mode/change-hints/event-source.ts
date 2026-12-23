// @ts-check
/**
 * Which source of change hints each repository has, and why (HEY-287). PURE: the board, `board_status` and the Settings page share these rows.
 */

/** What `tickets.eventSources` may say of a repository. `auto`, which an absent entry means, picks the best source that works. */
export const EVENT_SOURCE_SETTINGS = ["auto", "webhook", "poll"] as const;

export type EventSourceSetting = (typeof EVENT_SOURCE_SETTINGS)[number];

/** The source a repository has. `poll` is the board's own timers, which run beside every source. */
export type EventSource = "webhook" | "poll";

/** What this host's event receiver is: heard from lately, gone quiet, not declared, or declared in a way that could not be read. */
export type ReceiverState = "up" | "down" | "none" | "unreadable";

/** One repository of `clones` as it is shown. `failing` marks a forced source that is not working, so the repository is polled meanwhile. */
export type EventSourceRow = Readonly<{ repository: string; source: EventSource; reason: string; failing?: true }>;

/** How long after a repository's last delivery the automatic choice still says `webhook`, in ms. */
export const DELIVERY_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** Why no delivery can arrive, for each receiver that is not up. */
const NO_RECEIVER: Readonly<Record<Exclude<ReceiverState, "up">, string>> = {
  down: "the event receiver is down",
  none: "this machine has no event receiver",
  unreadable: "this machine's events setting could not be read",
};

/** What a repository's choice is made from. `slug` is the `owner/name` its clone's origin names, or undefined; `deliveredAt` is when its last delivery was stored. */
export type SourceFacts = Readonly<{ repository: string; setting: EventSourceSetting; receiver: ReceiverState; slug: string | undefined; deliveredAt: number | undefined; now: number }>;

/**
 * The row of the repository `facts` describe.
 * @param facts its setting, the receiver, its origin and its last delivery
 */
export function eventSourceRow(facts: SourceFacts): EventSourceRow {
  const { repository, setting, receiver } = facts;
  if (setting === "poll") return { repository, source: "poll", reason: "set to poll in tickets.eventSources" };
  if (setting === "webhook") return forcedWebhookRow(repository, receiver);
  return receiver === "up" ? automaticRow(facts) : { repository, source: "poll", reason: NO_RECEIVER[receiver] };
}

/**
 * The row of a repository forced to `webhook`: used as soon as the receiver is up, with no earlier delivery needed.
 * @param repository the name in `clones`
 * @param receiver what the receiver is
 */
function forcedWebhookRow(repository: string, receiver: ReceiverState): EventSourceRow {
  const set = "set to webhook in tickets.eventSources";
  if (receiver === "up") return { repository, source: "webhook", reason: set };
  return { repository, source: "poll", reason: `${set}, but ${NO_RECEIVER[receiver]}; polled meanwhile`, failing: true };
}

/**
 * The automatic choice with the receiver up: `webhook` only for a repository that has delivered lately, so the board never claims a webhook that is not set up for it.
 * @param facts the repository's origin and last delivery, and the time
 * @param facts.repository the name in `clones`
 * @param facts.slug what its origin names
 * @param facts.deliveredAt when it last delivered
 * @param facts.now the time
 */
function automaticRow({ repository, slug, deliveredAt, now }: SourceFacts): EventSourceRow {
  if (slug === undefined) return { repository, source: "poll", reason: "the clone's origin names no GitHub repository" };
  if (deliveredAt === undefined || now - deliveredAt > DELIVERY_FRESH_MS) return { repository, source: "poll", reason: "no delivery from this repository in 7 days" };
  return { repository, source: "webhook", reason: "a delivery from this repository in the last 7 days" };
}

/**
 * The one line `board_status` says of the `rows`: how many repositories have each source, and each forced source that is not working.
 * @param rows every repository's row, at least one
 */
export function eventSourcesLine(rows: readonly EventSourceRow[]): string {
  const webhook = rows.filter(({ source }) => source === "webhook").length;
  const failing = rows.filter((row) => row.failing === true).map(({ repository }) => repository);
  const forced = failing.length === 0 ? "" : `; forced to webhook but polled meanwhile: ${failing.join(", ")}`;
  return `GitHub changes: ${webhook} by webhook, ${rows.length - webhook} by polling${forced}`;
}
