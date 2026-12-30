/** What a plan is refused for before it is made: a fake, old keys, a plugin that is not installed. */

import type { Providers } from "../../../ticket-mode/providers/providers.types.ts";
import { blockOf, CONCERN_LABEL } from "../../concerns.ts";
import type { CatalogPlugin } from "../../manifest.types.ts";
import type { Target } from "../manage.types.ts";
import { enableRefusal, fakeRefusal } from "../rules.ts";
import { installCommandOf } from "./install-command.ts";
import { refuse } from "./refusal.ts";
import { isInstalled } from "./target.ts";

/**
 * Refuses a fake, which the reader accepts (core's tests enable one) and which has no code to run on a host: unless the reader refuses it first, with its own, kinder, sentence.
 * @param plugin the plugin to refuse if it is a fake
 */
export function refuseFake(plugin: CatalogPlugin): void {
  const fake = enableRefusal(plugin) === null ? fakeRefusal(plugin) : null;
  if (fake !== null) refuse(fake);
}

/**
 * Refuses while any old key still stands for a setting of the block: the block would be written beside it, and the reader refuses a block and an alias that disagree. Messaging is no block and has no old keys.
 * @param target the plugin and the place it is configured in
 * @param target.plugin the plugin
 * @param target.place the place its settings are in
 * @param providers the blocks of the host file and the old keys the reader found
 */
export function refuseWhileAliased({ plugin, place }: Target, providers: Providers): void {
  if (blockOf(plugin.concern) === null) return;
  if (providers.aliases.some(({ new: at }) => at === place.block || at.startsWith(`${place.block}.`))) {
    refuse(`${CONCERN_LABEL[plugin.concern]} settings are still read from old keys: run \`atomaut doctor --fix\` to move them to ${place.block}, then try again`);
  }
}

export function refuseUnlessInstalled(target: Target): void {
  if (!isInstalled(target)) refuse(`${target.plugin.name} is not installed: run \`${installCommandOf(target.plugin, target.report)}\``);
}
