import type { EVENT_SOURCE_SETTINGS } from "./event-source.ts";

/** The source a repository has. `poll` is the board's own timers, which run beside every source. */
export type SourceName = "webhook" | "gh-listen" | "poll";

/** How `gh event listen` stands for one repository: its open pull requests, how many are listened to, and why the board has stopped trying for a while, or null. */
export type Listening = Readonly<{ open: number; attached: number; failure: string | null }>;

/** What this host's event receiver is: heard from lately, gone quiet, not declared, or declared in a way that could not be read. */
export type ReceiverState = "up" | "down" | "none" | "unreadable";

/** One repository of `clones` as it is shown. `failing` marks a forced source that is not working, so the repository is polled meanwhile. */
export type EventSourceRow = Readonly<{ repository: string; source: SourceName; reason: string; failing?: true }>;

/** What a repository's choice is made from. `deliveredAt` is when its last delivery was stored. */
export type SourceFacts = Readonly<{ repository: string; setting: EventSourceSetting; receiver: ReceiverState; deliveredAt: number | undefined; now: number; listening?: Listening }>;

/** What `tickets.eventSources` may say of a repository: one of the words of EVENT_SOURCE_SETTINGS. */
export type EventSourceSetting = (typeof EVENT_SOURCE_SETTINGS)[number];

/** One case of the source a repository has: its facts, and the row it is shown as. */
export type SourceRowCase = Readonly<{ name: string; facts: Partial<SourceFacts>; expected: Omit<EventSourceRow, "repository"> }>;

/** The options of the book a test builds: the settings of some repositories, and clones beside the two it has. */
export type BookedOptions = Readonly<{ settings?: Record<string, "auto" | "webhook" | "poll">; more?: Readonly<Record<string, string>> }>;

/** The repositories a test declares in its host file, each with its key. */
export type DeclaredRepositories = { key: string; repo: string }[];

/** One case of a refused tickets.eventSources: its name, the value, and the message it must give. */
export type EventSourceRefusalCase = { name: string; eventSources: unknown; message: RegExp };
