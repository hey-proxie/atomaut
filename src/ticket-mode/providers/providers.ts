/**
 * module: ticket mode's provider blocks -- the named blocks under `tickets.providers`, which plugin each concern uses, its own settings, and the old keys that still stand for them (A11-144, A11-158)
 *
 * A CONCERN IS A BLOCK, AND A BLOCK NAMES ITS PLUGIN. `tracker` is the tracker (`linear`), `codeHost` the code host (`github`), `publish` what a person's
 * chosen pull requests are announced with (`slack`, or `none`), `reviewer` the reviewer (`atomic`, or `none`) and `exposure` where the board and the
 * worker terminal are served (`local`, or `tailscale`). Since A11-158 the block is an AGENT-ORG PLUGIN's config (not a Claude plugin: `tickets.plugins` is those):
 * `provider` names a plugin of the registry (`src/plugins/registry.ts`) whose concern is the block's, `enabled` turns it off without forgetting its settings (absent
 * is true, so no host file changed), and the rest are the plugin's declared settings. A plugin the catalog does not hold is refused by name, and so is a setting
 * it does not declare.
 *
 * ONE PLUGIN PER CONCERN. A block names one plugin, so at most one is enabled for a concern. Exactly one tracker and one code host must be enabled: `enabled: false`
 * on either is refused by name. For the publisher, the reviewer and the exposure, `enabled: false` reads as no plugin (`none`, no reviewer, loopback only).
 *
 * A PLUGIN THE LOADER WOULD REFUSE IS REFUSED HERE, AT START. A contract major this atomaut does not read, and (while core still runs a concern's built-in) any plugin
 * but that built-in, are refused naming the plugin and the fix, so a host file never says one thing while core does another.
 *
 * EACH PROVIDER READS ITS OWN BLOCK, AND ITS OWN ALIASES. An alias is an old key this release still reads for a setting of a block (A11-143
 * Decision 6); `doctor --fix` moves it. A block wins over an alias. Both naming a setting with the SAME value reads the alias as stale; with
 * DIFFERENT values the file is refused naming both keys, because choosing one silently would change behaviour. A missing block with no alias is the
 * provider's default, and it is reported as `default`, so doctor can say so.
 *
 * PURE: the caller passes the parsed host file, and nothing is read here. Each setting comes back as its RAW value and the key it was read from, so
 * the validators in `settings.ts` check it under the name the person wrote, and so a refusal names where the bad value is.
 */
import type { ProviderBlock } from "../../plugins/concerns.ts";
import { PROVIDER_BLOCKS } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import { knownHostFile } from "../settings/unknown-settings.ts";
import { codeHostOf } from "./blocks/code-host.ts";
import { exposureOf } from "./blocks/exposure.ts";
import { publishOf } from "./blocks/publish.ts";
import { reviewerOf } from "./blocks/reviewer.ts";
import { trackerOf } from "./blocks/tracker.ts";
import { isObject } from "./provider-naming.ts";
import type { Providers, ReportsInputs } from "./providers.types.ts";
import type { AliasRead, BlockReport } from "./setting-reads.types.ts";

export type { ProviderBlock } from "../../plugins/concerns.ts";
export { PROVIDER_BLOCKS } from "../../plugins/concerns.ts";
export { choosable, concernSettingsOf, DEFAULT_PROVIDER } from "./provider-naming.ts";

/**
 * The release that refuses the old keys by name (A11-143 Decision 6): until it, each old key is read as an alias. The next release sets this to its own
 * version and removes the alias reads; this release only records the version.
 */
export const ALIASES_REFUSED_FROM = "0.263.0";

/**
 * Whether the block runs a plugin: it names one, and it is enabled. The board's nullable settings (`publish`, `reviewer`, `serve`) are null when this is false.
 * @param report the block's report
 */
export const isActive = (report: BlockReport): boolean => report.enabled && report.provider !== "none";

/**
 * The providers a host file's text names, read LEASHED: text that is missing, is not JSON or is refused by {@link resolveProviders} is the defaults. For a caller that acts on
 * the plugins a machine has whether or not its host file reads as ticket settings (doctor shows the code host's rows, and update keeps its extension), as they always did.
 * @param text the host file's text, or none when there is no file
 * @param catalog the registry the plugins are named in
 */
export function providersOfText(text: string | null, catalog: Catalog = defaultCatalog()): Providers {
  try {
    return resolveKnownProviders(text === null ? {} : JSON.parse(text), catalog);
  } catch {
    return resolveProviders({}, catalog);
  }
}

/**
 * {@link resolveProviders} of the host file without the settings this version does not know (HEY-399): what a command or the board runs on. `doctor` and `config` read strictly.
 * @param host the parsed host file
 * @param catalog the registry the plugins are named in
 */
export function resolveKnownProviders(host: unknown, catalog: Catalog = defaultCatalog()): Providers {
  return resolveProviders(knownHostFile(host, catalog).host, catalog);
}

/**
 * Each block's plugin and settings, and each old key still read, from the parsed host file. PURE: the caller reads and parses the file, and `catalog` is the
 * registry's (this checkout's, unless a test passes its own). Refused by name: a block that is not one of the five, a plugin that is not one of its concern's, one
 * whose contract major this atomaut does not read, one core is pinned off, a setting its plugin does not declare, `enabled: false` on the tracker or the code
 * host, and a block and an alias that name one setting with different values.
 * @param host the parsed host file
 * @param catalog the registry the plugins are named in
 */
export function resolveProviders(host: unknown, catalog: Catalog = defaultCatalog()): Providers {
  const root = isObject(host) ? host : {};
  const tickets = isObject(root.tickets) ? root.tickets : {};
  // A list of old keys for each block, so that one block's old key never reads as another's (`sourceOf`).
  const reads: Record<ProviderBlock, AliasRead[]> = { tracker: [], codeHost: [], publish: [], reviewer: [], exposure: [] };
  const reports = reportsOf({ root, tickets, blocks: blocksOf(tickets), reads, catalog });
  return Object.freeze({ blocks: Object.freeze(reports), aliases: Object.freeze(Object.values(reads).flat()) });
}

/**
 * The reports of the five blocks, each read in turn: the old keys are read in the order the blocks are listed here.
 * @param options the inputs of the five reads
 * @param options.root the host file's root
 * @param options.tickets the host file's tickets
 * @param options.blocks the blocks under `tickets.providers`, by name
 * @param options.reads each block's own list of the old keys it reads, which its read adds to
 * @param options.catalog the registry the plugins are named in
 */
function reportsOf({ root, tickets, blocks, reads, catalog }: ReportsInputs): Record<ProviderBlock, BlockReport> {
  return {
    tracker: trackerOf({ block: blocks.tracker, tickets, read: reads.tracker, catalog }),
    codeHost: codeHostOf({ block: blocks.codeHost, root, read: reads.codeHost, catalog }),
    publish: publishOf({ block: blocks.publish, tickets, read: reads.publish, catalog }),
    reviewer: reviewerOf({ block: blocks.reviewer, tickets, read: reads.reviewer, catalog }),
    exposure: exposureOf({ block: blocks.exposure, tickets, read: reads.exposure, catalog }),
  };
}

/**
 * The blocks under `tickets`, refused by name when one is not a block of this release.
 * @param tickets the host file's tickets
 */
function blocksOf(tickets: Record<string, unknown>): Record<string, unknown> {
  const providers = tickets.providers;
  if (providers === undefined) return {};
  if (!isObject(providers)) {
    throw new TicketSettingsRefusalError("tickets.providers", "must be an object of named blocks, such as { \"tracker\": { \"provider\": \"linear\" } }");
  }
  refuseUnknownBlocks(providers);
  return providers;
}

/**
 * Refuse by name each key of `tickets.providers` that is not one of the five blocks.
 * @param providers the blocks under `tickets.providers`, by name
 */
function refuseUnknownBlocks(providers: Record<string, unknown>): void {
  for (const name of Object.keys(providers)) {
    if (!(PROVIDER_BLOCKS as readonly string[]).includes(name)) {
      throw new TicketSettingsRefusalError(`tickets.providers.${name}`, `is not a provider block: the blocks are ${PROVIDER_BLOCKS.join(", ")}`);
    }
  }
}
