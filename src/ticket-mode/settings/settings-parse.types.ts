import type { Catalog } from "../../plugins/manifest.ts";
import type { Providers } from "../providers/providers.types.ts";

/** The host file's fields that the readers of each part of the settings share: where the state and the instance are, and the plan pattern. */
export type Head = Readonly<{
  host: Record<string, unknown>;
  home: string;
  repos: Record<string, string>;
  tickets: Record<string, unknown>;
  stateDir: string;
  session: string;
  instance: string;
  plan: string | null;
}>;

/** The parts of the settings that the providers, ports and connectors make up. */
export type Parts = Readonly<{
  providers: Providers;
  ports: Readonly<{ port: number; uiPort: number }>;
  stackRequired: boolean;
  otherConnectors: readonly string[];
}>;

/** What `parseTicketSettings` is given besides the host file: the home directory, the machine's host name and the plugin catalog. */
export type ParseGiven = Readonly<{ home?: string; machine?: string; catalog?: Catalog }>;
