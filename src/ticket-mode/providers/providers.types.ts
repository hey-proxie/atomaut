import type { ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import type { Named } from "./provider-naming.types.ts";
import type { AliasRead, BlockReport, Found, Setting } from "./setting-reads.types.ts";

/** Every block, and every old key the file still reads. */
export type Providers = Readonly<{ blocks: Readonly<Record<ProviderBlock, BlockReport>>; aliases: readonly AliasRead[] }>;

/** The inputs of the five blocks' reads: the host file's root and tickets, its blocks, each block's list of old keys, and the registry. */
export type ReportsInputs = Readonly<{ root: Record<string, unknown>; tickets: Record<string, unknown>; blocks: Record<string, unknown>; reads: Record<ProviderBlock, AliasRead[]>; catalog: Catalog }>;

/** The inputs of a block's read: the block's value, the host file's tickets, the old keys read so far, and the registry. */
export type ReadInputs = Readonly<{ block: unknown; tickets: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/** The inputs of the exposure's plugin: the plugin its block names, the old `tickets.serve`, and the old keys read so far. */
export type ExposureNamingInputs = Readonly<{ given: Named | undefined; serve: Found | undefined; read: AliasRead[] }>;

/** The inputs of the exposure's `tailnetPorts`: its plugin, the host file's tickets, the block's own settings and the old keys read so far. */
export type TailnetInputs = Readonly<{ named: Named; tickets: Record<string, unknown>; own: OwnReader; read: AliasRead[] }>;

/** Reads a setting of a block by its name, at the block's own key, or none. */
export type OwnReader = (name: string) => Found | undefined;

/** The inputs of a reviewer block with no plugin named: the old `tickets.reviewer` value, and the block's settings. */
export type UnnamedReviewerInputs = { alias: unknown; settings: Record<string, Setting> };

/** The inputs of a publish block with no plugin named: the old `tickets.publish` object, and the block's `when` setting. */
export type UnnamedPublishInputs = { alias: Record<string, unknown> | undefined; when: Record<string, Setting> };

/** The inputs of a publish block that names provider `none`: the block, its object, the old object, the plugin and the `when` setting. */
export type NoPublisherInputs = Readonly<{ block: unknown; own: Record<string, unknown>; alias: Record<string, unknown> | undefined; named: Named; when: Record<string, Setting> }>;

/** The old `tickets.publish` object and the publish settings the block holds, compared by their values. */
export type PublishAliasInputs = { alias: Record<string, unknown>; fromBlock: Record<string, unknown> };

/** The inputs of the code host's read: the block's value, the host file's root, the old keys read so far, and the registry. */
export type CodeHostInputs = Readonly<{ block: unknown; root: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/** The inputs of the tracker's `key`: its plugin, the block's own settings, the host file's tickets, the old keys read so far and the registry. */
export type TrackerKeyInputs = Readonly<{ provider: Named; own: OwnReader; tickets: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/** The settings of a plugin that its block does not read by name: its block, the block's value as the file holds it, and the plugin. */
export type OwnSettingsInputs = Readonly<{ block: ProviderBlock; value: unknown; provider: string }>;
