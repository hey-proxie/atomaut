import type { ConfidenceReading } from "./decisions/provider-confidence.types.ts";
import type { MessagingOn } from "./messaging/config.ts";
import type { createMessenger } from "./messaging/core.ts";
import type { createLedger } from "./messaging/ledger/ledger.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows/record-shapes.types.ts";

/** Where the day's reading is posted: the announcements channel, the chairman's chat, or a comment on the tracker epic. */
export type Destination = "channel" | "chairman-chat" | "tracker-comment";

/** The messenger's configuration, as the messenger takes it. */
export type MessengerConfig = NonNullable<Parameters<typeof createMessenger>[0]["config"]>;

/** How the reading gets out: through the messenger (with its ledger), or into the tracker through the code host. */
export type Delivery =
  | { via: "messenger"; provider: Parameters<typeof createMessenger>[0]["provider"]; ledger: ReturnType<typeof createLedger>; config?: MessengerConfig }
  | { via: "tracker"; repo: string; run: RowsRun };

/** One day's post: the reading, whether a provider is declared, how it is delivered, and the time. */
export type PostInput = { reading: ConfidenceReading; providerDeclared: boolean; delivery: Delivery; now: number };

/** What a post did: posted (with where and the reference), or not, and why. */
export type PostResult =
  | { posted: true; destination: Destination; ref: string; key: string; text: string }
  | { posted: false; why: "no-provider" | "already-posted" | "not-sent"; detail?: string };

/** The messenger delivery's input: the messaging configuration and the time. */
export type MessengerDeliveryInput = { config: MessagingOn; now: number };

/** The messenger post's input: the messenger delivery, the day's key and text, and the time. */
export type PostThroughMessengerInput = { delivery: MessengerDelivery; key: string; text: string; now: number };

/** The tracker post's input: the tracker delivery, the text, and the day. */
export type PostToTrackerInput = { delivery: TrackerDelivery; text: string; day: string };

/** The part of a Node.js system error that is read: its code, when it has one. */
export type ErrnoLike = { code?: string };

/** The messenger delivery: the messenger's provider and ledger, and the messenger's configuration when there is one. */
export type MessengerDelivery = Extract<Delivery, { via: "messenger" }>;

/** The tracker delivery: the repository the day's comment goes to, and the runner the code host is handed. */
export type TrackerDelivery = Extract<Delivery, { via: "tracker" }>;

/** One decision's answers, by what was answered: the value, its confidence, and whether it fell back. */
export type Answer = Record<string, unknown>;

/** The options of the test's fake provider: whether it has the announcements channel as well as the chairman's chat. */
export type ChatOptions = { channel: boolean };

/** The provider a post through the messenger is sent with. */
export type MessengerProvider = Extract<MessengerDelivery, { via: "messenger" }>["provider"];
