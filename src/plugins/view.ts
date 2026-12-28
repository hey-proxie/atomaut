// @ts-check
import { basename } from "node:path";

import { isActive } from "../ticket-mode/providers/providers.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import { blockOf, type Concern, CONCERN_LABEL, CONCERNS } from "./concerns.ts";
import type { CatalogPlugin } from "./manifest.types.ts";
import type { Catalog } from "./manifest.types.ts";
import { pluginsOfConcern } from "./registry.ts";
import { enableRefusal, fakeRefusal } from "./rules.ts";
import type { ConcernView } from "./view.types.ts";
import type { MessagingPlace } from "./view.types.ts";
import type { MessagingState } from "./view.types.ts";
import type { PluginState } from "./view.types.ts";
import type { PluginView } from "./view.types.ts";




export const PROJECT_MESSAGING: MessagingPlace = { file: "project.json", block: "messaging" };
export const HOST_MESSAGING: MessagingPlace = { file: "host.json", block: "tickets.messaging" };

/** The place that `state`, a messaging state, says its key is in: the project's, unless it says it is a ticket-only host's. */
export const messagingPlaceOf = (state: MessagingState): MessagingPlace => state.place ?? PROJECT_MESSAGING;

/**
 * A messaging manifest declares its keys in the project's form, `messaging.<name>`. This is that `key` as the host reads it at `place`: `tickets.messaging.<name>` on a ticket-only host.
 * A key that is not a messaging key (a provider block's) is returned as it is.
 */
export const messagingKeyAt = (key: string, place: MessagingPlace): string => (key.startsWith("messaging.") ? `${place.block}${key.slice("messaging".length)}` : key);

/** The `place` as a sentence says it: `project.json's messaging key`, or `host.json's tickets.messaging`. */
export const messagingPlaceWords = (place: MessagingPlace): string => (place.file === "project.json" ? `${place.file}'s ${place.block} key` : `${place.file}'s ${place.block}`);


/** The default each block takes with no block and no alias, in the words doctor says it with. */
export const DEFAULT_TEXT: Readonly<Record<string, string>> = {
  tracker: "linear, with the Keychain service agent-org-linear",
  codeHost: "github, with every role on a user account",
  publish: "none, which publishes nothing",
  reviewer: "none, which starts no reviewer",
  exposure: "local, on loopback with ports 4747 and 4748",
};

/**
 * Where a plugin's code lives, in the words `list` gives: its folder under `plugins/`, which is not always its name (`plugins/atomic-reviewer` is `atomic`).
 * @param plugin the plugin whose code is located
 */
export const whereOf = (plugin: CatalogPlugin): string => (plugin.dir === null ? "fake" : `plugins/${basename(plugin.dir)}`);

/**
 * One view per concern, in the order tracker, code host, publisher, reviewer, exposure, messaging.
 * @param providers the blocks the project and host files name
 * @param catalog the plugins known to this atomaut
 * @param messaging the messaging key as the project reads it
 */
export function viewConcerns(providers: Providers, catalog: Catalog, messaging: MessagingState): readonly ConcernView[] {
  return CONCERNS.map((concern) => (concern === "messaging" ? viewOfMessaging(catalog, messaging) : viewOfBlock(concern, providers, catalog)));
}

function viewOfMessaging(catalog: Catalog, messaging: MessagingState): ConcernView {
  const named = messaging.provider;
  const enabled = named !== null && "enabled" in messaging && messaging.enabled;
  const source = named === null ? messaging.why : `configured in ${messagingPlaceWords(messaging.place ?? PROJECT_MESSAGING)}`;
  const plugins = pluginsOfConcern(catalog, "messaging").map((plugin): PluginView => ({
    name: plugin.name, state: plugin.name === named ? (enabled ? "enabled" : "disabled") : "available", contract: plugin.contract, where: whereOf(plugin), description: plugin.description,
    refusal: enableRefusal(plugin) ?? fakeRefusal(plugin),
  }));
  return { concern: "messaging", label: CONCERN_LABEL.messaging, enabled: enabled ? named : null, source, plugins, note: null };
}

function viewOfBlock(concern: Concern, providers: Providers, catalog: Catalog): ConcernView {
  const block = blockOf(concern)!;
  const report = providers.blocks[block];
  return { concern, label: CONCERN_LABEL[concern], enabled: isActive(report) ? report.provider : null, source: sourceWords(providers, block),
    plugins: pluginsOfConcern(catalog, concern).map((plugin) => viewOfPlugin(plugin, report)), note: null };
}

/**
 * What a block's settings came from, in the words a row gives: its block, the old keys it still reads, or the default it takes with no block.
 * @param providers the blocks the project and host files name
 * @param block the block whose source is wanted
 */
export function sourceWords(providers: Providers, block: keyof Providers["blocks"]): string {
  const report = providers.blocks[block];
  if (report.from === "block") return `from tickets.providers.${block}`;
  if (report.from === "default") return `no block: the default, ${DEFAULT_TEXT[block]}, applies`;
  const aliases = providers.aliases.filter(({ new: place }) => place === `tickets.providers.${block}` || place.startsWith(`tickets.providers.${block}.`));
  return `from aliases (${aliases.map(({ old }) => old).join(", ")})`;
}

function viewOfPlugin(plugin: CatalogPlugin, report: BlockReport): PluginView {
  return { name: plugin.name, state: stateOf(plugin, report), contract: plugin.contract, where: whereOf(plugin), description: plugin.description, refusal: enableRefusal(plugin) ?? fakeRefusal(plugin) };
}

function stateOf(plugin: CatalogPlugin, report: BlockReport): PluginState {
  if (report.provider !== plugin.name) return "available";
  return report.enabled ? "enabled" : "disabled";
}

const pad = (text: string, width: number): string => text.padEnd(width);

/**
 * The text of `atomaut plugin list`: a section per concern, then every plugin the registry refused.
 * @param views the view of each concern, in order
 * @param catalog the plugins known, with the refusals the registry gave
 */
export function formatList(views: readonly ConcernView[], catalog: Catalog): string {
  const lines = views.flatMap(linesOfConcern);
  if (catalog.refusals.length > 0) lines.push("refused by the registry:", ...catalog.refusals.map(({ why }) => `  ${why}`));
  return lines.join("\n");
}

/** The section of one concern's `view`: its heading, then a line for each of its plugins, the names lined up. */
function linesOfConcern(view: ConcernView): string[] {
  const width = Math.max(...view.plugins.map(({ name }) => name.length), 0);
  return [`${view.label}: ${view.enabled ?? "none"} (${view.source})`, ...view.plugins.map((plugin) => lineOfPlugin(plugin, width))];
}

/** The line of `plugin`, its name padded to `width`. */
function lineOfPlugin(plugin: PluginView, width: number): string {
  const refusal = plugin.refusal === null ? "" : `  refused: ${plugin.refusal}`;
  return `  ${pad(plugin.name, width)}  ${pad(plugin.state, 9)}  contract ${plugin.contract}  ${plugin.where}${refusal}`;
}
