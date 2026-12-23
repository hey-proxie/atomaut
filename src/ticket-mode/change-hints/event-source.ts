// @ts-check
/**
 * Which source of change hints each repository has, and why (HEY-287). PURE: the board, `board_status` and the Settings page share these rows.
 */

/** What `tickets.eventSources` may say of a repository. `auto`, which an absent entry means, picks the best source that works. */
export const EVENT_SOURCE_SETTINGS = ["auto", "webhook", "gh-listen", "poll"] as const;

export type EventSourceSetting = (typeof EVENT_SOURCE_SETTINGS)[number];

/** The source a repository has. `poll` is the board's own timers, which run beside every source. */
export type SourceName = "webhook" | "gh-listen" | "poll";

/** How `gh event listen` stands for one repository: its open pull requests, how many are listened to, and why the board has stopped trying for a while, or null. */
export type Listening = Readonly<{ open: number; attached: number; failure: string | null }>;

/** The most pull requests listened to at once: each is a process, and GitHub limits an account's subscriptions. */
export const MAX_LISTENERS = 10;

/** What this host's event receiver is: heard from lately, gone quiet, not declared, or declared in a way that could not be read. */
export type ReceiverState = "up" | "down" | "none" | "unreadable";

/** One repository of `clones` as it is shown. `failing` marks a forced source that is not working, so the repository is polled meanwhile. */
export type EventSourceRow = Readonly<{ repository: string; source: SourceName; reason: string; failing?: true }>;

/** How long after a repository's last delivery the automatic choice still says `webhook`, in ms. */
export const DELIVERY_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** Why no delivery can arrive, for each receiver that is not up. */
const NO_RECEIVER: Readonly<Record<Exclude<ReceiverState, "up">, string>> = {
  down: "the event receiver is down",
  none: "this machine has no event receiver",
  unreadable: "this machine's events setting could not be read",
};

/** What a repository's choice is made from. `deliveredAt` is when its last delivery was stored. */
export type SourceFacts = Readonly<{ repository: string; setting: EventSourceSetting; receiver: ReceiverState; deliveredAt: number | undefined; now: number; listening?: Listening }>;

/**
 * The row of the repository `facts` describe.
 * @param facts its setting, the receiver and its last delivery
 */
export function eventSourceRow(facts: SourceFacts): EventSourceRow {
  const { repository, setting, receiver } = facts;
  if (setting === "poll") return { repository, source: "poll", reason: "set to poll in tickets.eventSources" };
  if (setting === "webhook") return forcedWebhookRow(repository, receiver);
  if (setting === "gh-listen") return forcedListenRow(facts);
  const hooked: EventSourceRow = receiver === "up" ? automaticRow(facts) : { repository, source: "poll", reason: NO_RECEIVER[receiver] };
  return hooked.source === "webhook" ? hooked : listenedRow(hooked, facts.listening);
}

/**
 * The words for how many pull requests are listened to.
 * @param listening how listening stands
 * @param listening.open the repository's open pull requests
 * @param listening.attached how many are listened to
 */
const listeningWords = ({ open, attached }: Listening): string => `listening to ${attached} of ${open} open pull request${open === 1 ? "" : "s"}`;

/**
 * The automatic row of a repository no webhook serves: `gh-listen` while a pull request is listened to, else `polled` as it is, with why listening failed.
 * @param polled the row if nothing listens
 * @param listening how listening stands
 */
function listenedRow(polled: EventSourceRow, listening: Listening | undefined): EventSourceRow {
  if (listening !== undefined && listening.attached > 0) return { repository: polled.repository, source: "gh-listen", reason: listeningWords(listening) };
  if (!listening?.failure) return polled;
  return { ...polled, reason: `${polled.reason}; gh event listen failed: ${listening.failure}` };
}

/**
 * The row of a repository forced to `gh-listen`.
 * @param facts the repository and how listening stands
 * @param facts.repository the name in `clones`
 * @param facts.listening how listening stands
 */
function forcedListenRow({ repository, listening }: SourceFacts): EventSourceRow {
  const set = "set to gh-listen in tickets.eventSources";
  if (listening === undefined) return { repository, source: "poll", reason: `${set}, but the code host cannot listen; polled meanwhile`, failing: true };
  if (listening.attached > 0) return { repository, source: "gh-listen", reason: `${set}; ${listeningWords(listening)}` };
  if (listening.failure) return { repository, source: "poll", reason: `${set}, but gh event listen failed: ${listening.failure}; polled meanwhile`, failing: true };
  return { repository, source: "poll", reason: `${set}; ${listening.open > 0 ? `not listening yet (at most ${MAX_LISTENERS} pull requests are listened to at once)` : "no open pull request to listen to"}` };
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
 * @param facts the repository's last delivery, and the time
 * @param facts.repository the name in `clones`
 * @param facts.deliveredAt when it last delivered
 * @param facts.now the time
 */
function automaticRow({ repository, deliveredAt, now }: SourceFacts): EventSourceRow {
  if (deliveredAt === undefined || now - deliveredAt > DELIVERY_FRESH_MS) return { repository, source: "poll", reason: "no delivery from this repository in 7 days" };
  return { repository, source: "webhook", reason: "a delivery from this repository in the last 7 days" };
}

/**
 * The one line `board_status` says of the `rows`: how many repositories have each source, and each forced source that is not working.
 * @param rows every repository's row, at least one
 */
export function eventSourcesLine(rows: readonly EventSourceRow[]): string {
  const count = (name: SourceName): number => rows.filter(({ source }) => source === name).length;
  const listened = count("gh-listen") === 0 ? "" : ` ${count("gh-listen")} by gh listen,`;
  const failing = rows.filter((row) => row.failing === true).map(({ repository }) => repository);
  const forced = failing.length === 0 ? "" : `; forced source not working, polled meanwhile: ${failing.join(", ")}`;
  return `GitHub changes: ${count("webhook")} by webhook,${listened} ${count("poll")} by polling${forced}`;
}
