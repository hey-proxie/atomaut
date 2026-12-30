import type { Concern } from "../concerns.ts";
export type ConcernView = Readonly<{ concern: Concern; label: string; enabled: string | null; source: string; plugins: readonly PluginView[]; note: string | null }>;

/** Where messaging is configured: the project's `messaging` key, or, on a ticket-only host with no project, the host file's `tickets.messaging` (HEY-102). */
export type MessagingPlace = Readonly<{ file: "project.json" | "host.json"; block: "messaging" | "tickets.messaging" }>;

/**
 * What the messaging key says, which is read from `project.json` (or, on a ticket-only host, `tickets.messaging` of the host file) and not from a provider block: the plugin it names, whether it is enabled, and its
 * settings. `place` says which file holds it; absent is the project's, as before HEY-102.
 */
export type MessagingState = Readonly<{ provider: string; enabled: boolean; settings: Readonly<Record<string, unknown>>; place?: MessagingPlace } | { provider: null; why: string; place?: MessagingPlace }>;

/** A plugin's state for its concern: in force, named by a block but switched off, or not named by any block. */
export type PluginState = "enabled" | "disabled" | "available";

export type PluginView = Readonly<{ name: string; state: PluginState; contract: string; where: string; description: string; refusal: string | null }>;
