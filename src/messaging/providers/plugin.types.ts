import type { PluginModule } from "../../plugins/manifest.types.ts";
import type { CatalogPlugin } from "../../plugins/manifest.types.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import type { MessagingOn } from "../config.ts";
import type { MessagingProvider } from "./provider-contract.types.ts";

/** A function that waits the given number of milliseconds. */
export type Sleep = (ms: number) => Promise<void>;

/**
 * What a caller may inject: its `fetch`, its clock and where its lines go (the real ones when absent), and a test's own catalog and importer.
 * A command gets its provider through this module and imports none, and a command that injects its own keeps it: the registry is only the default.
 * A wrong secret file is refused by the core's own reader (`SecretFileRefusal`), so every caller's handling of that refusal is unchanged.
 */
export type MessagingContext = Readonly<{
  fetch?: typeof fetch;
  sleep?: Sleep;
  log?: (line: string) => void;
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  catalog?: Catalog;
  importModule?: (url: string) => Promise<unknown>;
}>;

/** A messaging plugin as the catalog names it, with its loaded module. */
export type LoadedMessaging = { plugin: CatalogPlugin; module: PluginModule };

/** How a command builds the provider its configuration names: what `providers[config.provider]` was. */
export type ProviderFactory = (config: MessagingOn, context?: Readonly<{ fetch?: typeof fetch; log?: (line: string) => void }>) => Promise<MessagingProvider>;

/** The choices a caller makes about the providers it is given: whether the announcements channel's file is read. */
export type ProviderListOptions = { announcements?: boolean };
