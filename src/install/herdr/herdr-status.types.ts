/**
 * Types of `herdr-status.ts`: what the status file holds, the plugin steps that did not take, and the reads the parser takes.
 * @module
 */

/** The newest release a status entry saw, or the reason it saw none. */
export type NewestOrWhy = { newest: string } | { why: string };

/** What the last upkeep run saw of the newest releases, so `doctor` compares against them with no network (as `update lag` does with `update-status.json`, A11-90). */
export type HerdrStatus = Readonly<{
  checkedAt: string;
  herdr: NewestOrWhy;
  plugins: readonly PluginRecord[];
}>;

/** A plugin step that did not take at release `tag`: the command, herdr's own output (see `herdrOutput`) and when. Held until a newer tag is out or plugins.json shows the plugin fixed. */
export type PluginFailure = Readonly<{ command: string; tag: string; output: string; at: string }>;

/** What the last run saw of one plugin: its newest release (or why that is not known) and, while one holds, the step that failed. */
export type PluginRecord = Readonly<{ repo: string; failed?: PluginFailure }> & ({ readonly newest: string } | { readonly why: string });

/** The status file as it is read: absent, unreadable (with why), or a status. */
export type HerdrStatusFile = { kind: "absent" } | { kind: "unreadable"; why: string } | { kind: "status"; status: HerdrStatus };

/** Reads the text of the file at a path: the text, or null when there is no file. Throws when it cannot be read. */
export type ReadStatusText = (path: string) => string | null;

/** The three parts a status file must hold, each of the kind it is read as before it is checked further. */
export type StatusParts = { checkedAt: string; herdr: Record<string, unknown>; plugins: unknown[] };

/** The state herdr reports for one agent's integration: its name, its state, and the detail herdr gives. */
export type AgentIntegrationState = { name: string; state: string; detail: string };
