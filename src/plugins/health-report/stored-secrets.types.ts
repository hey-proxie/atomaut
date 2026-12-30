import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { ProviderBlock } from "../concerns.ts";
import type { MessagingState } from "../management/view.types.ts";
import type { Catalog } from "../manifest.types.ts";
import type { PluginDependencies } from "../manifest/dependencies.types.ts";

/** Where the secrets of the enabled plugins are named and how they are read. */
export type SecretSources = Readonly<{
  catalog: Catalog;
  /** The host file's providers, each reading of it that may name a place: as the run was asked, and as the file reads now. */
  providers: readonly Providers[];
  blocks: readonly ProviderBlock[];
  messaging: MessagingState;
  deps: PluginDependencies;
  platform: string;
  home: string;
}>;

/** What is stored now: every value to take out, and each plugin whose Keychain service could not be read, by the plugin's name. */
export type StoredSecrets = Readonly<{ values: readonly string[]; unread: Readonly<Record<string, string>> }>;

/** One place a plugin keeps a secret. */
export type PluginPlace = Readonly<{ plugin: string; kind: "path" | "keychain"; place: string }>;

/** What one place held: its values, or `unread` when its Keychain service could not be read. */
export type PlaceRead = Readonly<{ values: readonly string[]; unread?: true }>;

/** What a stand-in `security` answers for one service: its status and what it printed, or no program at all. */
export type KeychainAnswers = Readonly<Record<string, Readonly<{ status: number | null; stdout?: string }> | "throw">>;

/** A stand-in machine to read secrets from, and the Keychain services it was asked for. */
export type SecretReader = Readonly<{ deps: PluginDependencies; asked: string[] }>;
