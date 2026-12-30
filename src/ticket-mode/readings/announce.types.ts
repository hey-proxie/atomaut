// @ts-check
import type { MessagingOn } from "../../messaging/config.ts";
import type { createMessenger } from "../../messaging/core.ts";
import type { messagingProvider } from "../../messaging/providers/plugin.ts";
import type { loadMessaging } from "./announce.ts";

/** What the announcer reads and writes beside the messenger: where the project's declaration is, whose home holds the secrets and the ledger, the clock, where a line is said, and which lines were already said. */
export type AnnounceSeams = Readonly<{
  /** The checkout whose `.agent-org/project.json` declares `messaging`; none (an empty text) is a board with no project checkout. */
  checkout: string;
  home?: string;
  /** The environment that may name the host file the ledger's directory is declared in: `process.env` when absent. */
  env?: Readonly<Record<string, string | undefined>>;
  now: () => number;
  say: (line: string) => void;
  /** The lines said already, by reading and reason, so a state that lasts (messaging off) is said once for each reading and not at each read. */
  said?: Set<string>;
  /** The kinds' declarations the messenger is made with: {@link READING_CONFIG}. A test gives the kind as an ask, to see the destination assertion fail. */
  config?: Parameters<typeof createMessenger>[0]["config"];
  /** How the provider is built from the configuration: `messagingProvider`. */
  providerFor?: (config: MessagingOn, context: Readonly<{ log: (line: string) => void }>) => ReturnType<typeof messagingProvider>;
}>;

/** The project's messaging declaration when it is on, with the modules it was read with, or why it is not. */
export type Declaration = Readonly<{ config: MessagingOn; messaging: Messaging; why?: undefined } | { config: null; why: string }>;

/** The messaging modules a reading is told with, as {@link loadMessaging} loads them. */
export type Messaging = Awaited<ReturnType<typeof loadMessaging>>;

/** What a send is made with: the `seams` of the announcer and the loaded `messaging` modules. */
export type Sending = Readonly<{ seams: AnnounceSeams; messaging: Messaging }>;

/** What the messenger decided for one event: the event's key and the action it took. */
export type MessengerDecision = Readonly<{ key: string; action: string }>;

/** A step that says one line when it is run, and nothing else. */
export type OnRefusal = () => void;

/** The options of the test host: the project's declaration (null for none) and whether its provider has no announcements channel. */
export type HostOptions = Readonly<{ declaration?: Record<string, unknown> | "none"; channel?: false }>;
