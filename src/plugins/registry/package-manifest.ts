/** A bundled package's `agentOrg` field as a plugin, or the refusal that names what is wrong with it. */

import { join, resolve, sep } from "node:path";

import { type Concern, CONCERNS } from "../concerns.ts";
import { CONTRACT_VERSION } from "../contract-compatibility/version.ts";
import type { CatalogPlugin, CatalogRefusal, ManifestData } from "../manifest.types.ts";
import type { EntryExists, NameRefusal, PluginManifestInput } from "../registry.types.ts";
import { settingsOf } from "./manifest-settings.ts";
import { toolingOf } from "./tooling.ts";
import { isObject } from "./value-shapes.ts";

const PLUGIN_NAME = /^[a-z][a-z0-9-]*$/;
/**
 * Whether a relative path stays inside the directory it is joined to: no absolute path, and no `..` out of it.
 * @param path the relative path to check
 */
const isInsidePackage = (path: string): boolean => path !== "" && resolve("/package", path).startsWith(`/package${sep}`);

export function pluginOfManifest({ manifest, dir, directory, files }: PluginManifestInput): CatalogPlugin | CatalogRefusal {
  const named = nameOf(manifest.agentOrg, directory);
  if (typeof named !== "string") return { plugin: directory, why: `plugin ${directory}: ${named.why}` };
  const refuse = (why: string): CatalogRefusal => ({ plugin: named, why: `plugin ${named}: ${why}` });
  const packageRefusal = packageRefusalOf(named, directory, manifest);
  if (packageRefusal !== null) return refuse(packageRefusal);
  const data = manifestOf(manifest.agentOrg, (entry) => files.isFile(join(dir, entry)));
  if (typeof data === "string") return refuse(data);
  return Object.freeze({ ...data, name: named, where: "bundled", dir });
}

function packageRefusalOf(name: string, directory: string, manifest: Record<string, unknown>): string | null {
  if (!PLUGIN_NAME.test(name)) return name === directory ? "its directory name must be lower-case letters, digits and hyphens, starting with a letter: it is the plugin's name"
    : "its agentOrg.name must be lower-case letters, digits and hyphens, starting with a letter";
  const dependencies = isObject(manifest.dependencies) ? Object.keys(manifest.dependencies) : [];
  if (dependencies.length === 0) return null;
  return `package.json declares dependencies (${dependencies.join(", ")}), which a host's install does not install: a bundled plugin imports core's types only and declares none (ADR 0001)`;
}

/**
 * The name a package's plugin goes by: the optional `agentOrg.name`, else the package's directory (`plugins/atomic-reviewer` is the plugin `atomic`, since live host files name it so).
 * A declared name that is not text is the reason the package is refused, which then names the directory.
 * @param declared the package's `agentOrg` field, as declared
 * @param directory the package's folder name, which names it when none is declared
 */
function nameOf(declared: unknown, directory: string): string | NameRefusal {
  if (!isObject(declared) || declared.name === undefined) return directory;
  return typeof declared.name === "string" ? declared.name : { why: "agentOrg.name must be the plugin's name as text" };
}

/**
 * The manifest data of a package's `agentOrg` field, or the reason it is malformed. `entryExists` says whether a path inside the package is a file.
 * @param declared the package's `agentOrg` field, as declared
 * @param entryExists whether a path inside the package is a file
 */
function manifestOf(declared: unknown, entryExists: EntryExists): ManifestData | string {
  if (!isObject(declared)) return "agentOrg must be an object";
  const core = coreFieldRefusal(declared);
  if (typeof core === "string") return core;
  const { entry } = declared;
  if (typeof entry !== "string" || !isInsidePackage(entry)) return "agentOrg.entry must be the entry module's path inside the package, such as \"index.ts\"";
  if (!entryExists(entry)) return `agentOrg.entry ${JSON.stringify(entry)} is not a file in the package`;
  const { setUp } = declared;
  const isSetUpRefused = setUp !== undefined && (typeof setUp !== "string" || setUp === "");
  if (isSetUpRefused) return "agentOrg.setUp must be a sentence saying what is set up, such as \"Linear connected as the tracker\"";
  return manifestDetailsOf(declared, entry, setUp);
}

function manifestDetailsOf(declared: Record<string, unknown>, entry: string, setUp: string | undefined): ManifestData | string {
  const { concern } = declared;
  const settings = settingsOf(concern as Concern, declared.settings);
  if (typeof settings === "string") return settings;
  const tooling = toolingOf(declared.tooling, concern as Concern);
  if (typeof tooling === "string") return tooling;
  const { spoken = false } = declared;
  if (typeof spoken !== "boolean") return "agentOrg.spoken must be true or false";
  return { concern: concern as Concern, contract: declared.contract as string, description: declared.description as string, ...(setUp !== undefined && { setUp }), ...(spoken && { spoken }), entry, settings, tooling };
}

/**
 * Why the manifest's `concern`, `contract` and `description` are malformed, or null when all three are
 * well formed. The checks are the manifest's first three, in the order they are said.
 *
 * @param declared the package's `agentOrg` field, already known to be an object
 * @returns the first malformed field's reason, or null
 */
function coreFieldRefusal(declared: Record<string, unknown>): string | null {
  const { concern, contract, description } = declared;
  if (typeof concern !== "string" || !(CONCERNS as readonly string[]).includes(concern)) return `agentOrg.concern must be one of ${CONCERNS.join(", ")}, not ${JSON.stringify(concern)}`;
  if (typeof contract !== "string" || !CONTRACT_VERSION.test(contract)) return "agentOrg.contract must be \"<major>.<minor>\", such as \"1.0\"";
  if (typeof description !== "string" || description === "") return "agentOrg.description must be a sentence saying what the plugin does";
  return null;
}
