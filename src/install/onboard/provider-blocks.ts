/**
 * The provider blocks onboard writes into the host file's tickets: each block is filled, never overwritten, from the profile's blocks and the defaults.
 */
import type { providerBlocksOf } from "./onboard-profile.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import { DEFAULT_PROVIDER, resolveProviders } from "../../ticket-mode/providers/providers.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import { DEFAULT_TERMINAL_PORT, terminalAddress } from "../terminal.ts";
import { isObject } from "./host-file.ts";
import { OnboardRefusal } from "./run-inputs.ts";

export type PlannedBlocks = ReturnType<typeof providerBlocksOf>;

/**
 * The provider blocks onboard fills: each plugin the machine uses is INSTALLED AND ENABLED, as `atomaut plugin install` would write it: `provider` and `enabled: true`, beside
 * the profile's settings. The tracker and the code host always, so a fresh machine ends with a `linear` and a `github` block that `plugin list`, `disable` and `config` and the Settings page
 * read; each optional concern whose choice is not `none` too. The profile's reviewer identity and the terminal the exposure takes are added. The tracker's own settings are its plugin's
 * steps' (`runPluginSteps`).
 * @param input the profile's blocks and whether the web terminal is set up
 * @param input.planned the profile's provider blocks, or null without a profile
 * @param input.terminal whether the web terminal is set up
 */
export function blocksOf({ planned, terminal }: Readonly<{ planned: PlannedBlocks | null; terminal: boolean }>): Record<string, Record<string, unknown> | undefined> {
  return {
    tracker: installed(planned?.tracker ?? { provider: DEFAULT_PROVIDER.tracker }),
    codeHost: installed(planned?.codeHost ?? { provider: DEFAULT_PROVIDER.codeHost }),
    publish: planned === null ? undefined : installed(planned.publish),
    reviewer: planned === null ? undefined : installed(planned.reviewer),
    exposure: { ...installed(planned?.exposure ?? { provider: "local" }), terminal: terminal ? terminalAddress(DEFAULT_TERMINAL_PORT) : undefined },
  };
}

/**
 * A block that names a plugin, written enabled as `atomaut plugin install` writes it. `none` is no plugin, so a publisher or reviewer that is none is left as it is.
 * @param block the provider block to write
 */
const installed =(block: Record<string, unknown>): Record<string, unknown> => (block.provider === "none" ? block : { ...block, enabled: true });

/**
 * The providers the host file will hold once onboard has written it, as far as which plugin each block names: the profile's blocks beside the file's own.
 * @param input the host file, its tickets, the profile's blocks and the catalog
 * @param input.host the host file as an object
 * @param input.tickets the host file's tickets object
 * @param input.planned the profile's provider blocks, or null without a profile
 * @param input.catalog the plugins a block may name
 */
export function plannedProviders({ host, tickets, planned, catalog }: Readonly<{ host: Record<string, unknown>; tickets: Record<string, unknown>; planned: PlannedBlocks | null; catalog: Catalog }>): Providers {
  const names = providersWith(tickets, { tracker: planned?.tracker ?? { provider: DEFAULT_PROVIDER.tracker }, codeHost: planned?.codeHost, publish: planned?.publish, reviewer: planned?.reviewer, exposure: planned?.exposure });
  try {
    return resolveProviders({ ...host, tickets: { ...tickets, providers: names } }, catalog);
  } catch (err) {
    throw new OnboardRefusal(`the providers onboard would write are refused, so nothing is written: ${(err as Error).message}`);
  }
}

/**
 * The providers block by block. Each planned block is filled, never overwritten: a key the host file holds is kept, and a block a profile does not name is left
 * alone.
 * @param tickets the host file's tickets object
 * @param blocks the blocks onboard writes, by name
 */
export function providersWith(tickets: Record<string, unknown>, blocks: Record<string, Record<string, unknown> | undefined>): Record<string, unknown> {
  const providers: Record<string, unknown> = isObject(tickets.providers) ? { ...tickets.providers } : {};
  for (const [name, values] of Object.entries(blocks)) {
    if (values !== undefined) providers[name] = fill(providers[name], values);
  }
  return providers;
}

/** `block` with each of `values` it does not hold yet: a key the block already holds is kept as it is (A11-145). */
export function fill(block: unknown, values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const current = isObject(block) ? block : {};
  const missing = Object.entries(values).filter(([key, value]) => value !== undefined && current[key] === undefined);
  return { ...current, ...Object.fromEntries(missing) };
}
