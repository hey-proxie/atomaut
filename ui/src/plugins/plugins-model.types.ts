import type { ControlName } from "../../../src/ticket-mode/plugin-settings/plugins-section.ts";
import type { PluginsAnswer } from "../api/types.ts";
/** One concern of the plugins answer, as the page draws its card. */
export type Concern = PluginsAnswer["concerns"][number];

/** One plugin of a concern, as the server describes it. */
export type Plugin = Concern["plugins"][number];

/** How a status reads: whole, in need of attention, failed, or not known. A state is always said in words as well. */
export type Tone = "ok" | "warn" | "danger" | "unknown";

/** A status in words, with the tone that colours it. */
export type Status = Readonly<{ tone: Tone; text: string }>;

/** The part of a connection that says whether it is local: its kind. */
export type ConnectionKind = Readonly<{ kind: string }>;

/** One line of a card's checks: what is checked, what it found, how it reads, and what to run to fix it (a Copy button each). */
export type CheckRow = Readonly<{ name: string; detail: string; tone: Tone; fixes: readonly string[] }>;

/** The name of a button a plugin draws: every control but Configure, which is drawn in the card. */
export type ButtonName = Exclude<ControlName, "configure">;

/** What picking a plugin in the card's "Active plugin" choice does: the action it takes, or why it cannot be picked. Null for the plugin that is active already. */
export type Choice = Readonly<{ action: "install" | "enable"; reason: string | null }> | Readonly<{ action: null; reason: string }>;
