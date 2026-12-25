// @ts-check
/**
 * module: what an atomaut plugin declares, and what the registry knows of one (A11-158)
 *
 * A MANIFEST HAS TWO HALVES. The DATA half is JSON, the `agentOrg` field of the plugin package's `package.json`: its concern, contract version, description, entry
 * module, settings (each in `config-schema.ts`'s `SchemaEntry` shape, so the Settings page can draw the section) and agent tooling. It is read synchronously, because
 * `resolveProviders` is, and without importing any plugin code: "loads only enabled ones". The CODE half is the entry module's export (`PluginModule`), imported
 * only for an enabled plugin. The plugin's name is its package's directory name.
 *
 * A PLUGIN IMPORTS CORE'S TYPES ONLY (ADR 0001). Every runtime helper reaches it through `create(settings, deps)`.
 */
import type { Tooling } from "./manifest.types.ts";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
export type { FinalRefusal } from "./final-refusal.types.ts";
export type { ReviewDiff } from "../ticket-mode/reviewer-gate/review-diff.types.ts";
export type { Repair, Catalog, CatalogPlugin, ExecOptions, ExecResult, OnboardStep, PluginDependencies, RepairRuns } from "./manifest.types.ts";












/** The tooling of a plugin that declares none. */
export const NO_TOOLING: Tooling = Object.freeze({ mcpServers: [], connectors: [], skills: [] });































/** Re-exported for the held test files that import these from here. */
