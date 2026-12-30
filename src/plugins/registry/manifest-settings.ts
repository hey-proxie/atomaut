/** The `settings` a manifest declares, or the reason one of them is wrong. */

import type { SchemaEntry } from "../../ticket-mode/config-schema/config-schema.types.ts";
import { blockOf, type Concern } from "../concerns.ts";
import type { SettingsPlace } from "../registry.types.ts";
import { isObject, isText } from "./value-shapes.ts";

const isSchemaEntry = (value: unknown): value is SchemaEntry => isObject(value) && ["key", "type", "explanation", "breaks"].every((field) => typeof value[field] === "string") && isObject(value.edit);

/**
 * The settings a manifest declares, each keyed `tickets.providers.<block>.<name>`, or the reason one is wrong. Messaging has no block: its settings are keys of the project's `messaging`
 * (`messaging.<name>` in `project.json`). That is the project's form: a ticket-only host reads the same setting at `tickets.messaging.<name>`
 * in `host.json`, and `messagingKeyAt` resolves the key where the page shows it. A name with a dot (`key.path`) is a part of the setting before the dot, which the Settings page draws
 * as a row of its own: it must follow a setting the manifest declares, and it is not a setting of the block (`blockSettings`).
 * @param concern the manifest's concern
 * @param declared the manifest's `settings` field, as declared
 */
export function settingsOf(concern: Concern, declared: unknown): Readonly<Record<string, SchemaEntry>> | string {
  if (declared === undefined) return {};
  if (!isObject(declared)) return "agentOrg.settings must be an object of settings by name";
  const block = blockOf(concern);
  const keyPrefix = block === null ? "messaging" : `tickets.providers.${block}`;
  const file = block === null ? "project.json" : "host.json";
  for (const [name, entry] of Object.entries(declared)) {
    const refusal = settingRefusalOf(name, entry, { concern, keyPrefix, file, declared });
    if (refusal !== null) return refusal;
  }
  return declared as Readonly<Record<string, SchemaEntry>>;
}

/**
 * Why the setting `name`, declared as `entry`, is wrong for its `place`, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 * @param place where the manifest's settings are configured
 */
function settingRefusalOf(name: string, entry: unknown, place: SettingsPlace): string | null {
  if (!isSchemaEntry(entry)) return `agentOrg.settings.${name} must be a schema entry with a key, type, explanation, breaks and edit`;
  return placeRefusalOf(name, entry, place) ?? secretRefusalOf(name, entry) ?? enterRefusalOf(name, entry) ?? atInstallRefusalOf(name, entry) ?? placeholderRefusalOf(name, entry) ?? partRefusalOf(name, place.declared);
}

function placeRefusalOf(name: string, entry: SchemaEntry, { concern, keyPrefix, file }: SettingsPlace): string | null {
  if (entry.key !== `${keyPrefix}.${name}`) return `agentOrg.settings.${name}.key must be ${keyPrefix}.${name}, not ${JSON.stringify(entry.key)}`;
  if (entry.file !== file) return `agentOrg.settings.${name}.file must be ${file}: ${concern} is configured there, not in ${JSON.stringify(entry.file)}`;
  return null;
}

/**
 * Every secret has the command that sets it, which the page shows: why `entry`, the setting `name`, has none that is text, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function secretRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.secret !== undefined && !isText(entry.setCommand)) return `agentOrg.settings.${name} is a secret (${entry.secret}) and must declare setCommand, the exact command that sets it: the Plugins page shows it`;
  if (entry.setCommand !== undefined && !isText(entry.setCommand)) return `agentOrg.settings.${name}.setCommand must be the command as text`;
  return null;
}

/**
 * A part of a list's items (`gh.leadsWorkspaces[].id`) is a part of the list (`gh.leadsWorkspaces`): why `name` is a part of a setting `declared` lacks, or null.
 * @param name the setting's name, which may be a part of a list
 * @param declared the manifest's settings, by name
 */
function partRefusalOf(name: string, declared: Record<string, unknown>): string | null {
  const parent = name.includes(".") ? name.slice(0, name.lastIndexOf(".")).replace(/\[\]$/, "") : null;
  if (parent !== null && !Object.hasOwn(declared, parent)) return `agentOrg.settings.${name} is a part of ${parent}, which the manifest does not declare`;
  return null;
}

/**
 * A setting the page asks for at install gives the value it suggests: why the `atInstall` of `entry`, the setting `name`, is not non-empty text, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function atInstallRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.atInstall === undefined || isText(entry.atInstall)) return null;
  return `agentOrg.settings.${name}.atInstall must be the value the page suggests, as non-empty text`;
}

/**
 * A setting only the person can write: why the `placeholder` of `entry`, the setting `name`, is not `<…>` text, or stands beside an `atInstall`, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function placeholderRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.placeholder === undefined) return null;
  if (entry.atInstall !== undefined) return `agentOrg.settings.${name} declares both atInstall and placeholder: a setting has a value to suggest or it has none`;
  if (isText(entry.placeholder) && entry.placeholder.startsWith("<") && entry.placeholder.endsWith(">")) return null;
  return `agentOrg.settings.${name}.placeholder must be text in angle brackets, such as "<your value>"`;
}

/**
 * Why a setting's `enter` is wrong, or null: only a secret is entered on the page, only as a `token`, and only where its command names the place it goes when the file names none
 * (`{value|fallback}`), since that is where the instance stores it.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function enterRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.enter === undefined) return null;
  if (entry.enter !== "token") return `agentOrg.settings.${name}.enter must be "token", not ${JSON.stringify(entry.enter)}`;
  if (entry.secret === undefined) return `agentOrg.settings.${name}.enter is for a secret: declare secret ("path" or "keychain") with it`;
  if (!/\{value\|[^}]+\}/.test(entry.setCommand ?? "")) return `agentOrg.settings.${name}.enter needs setCommand to name where the secret goes by default, as {value|<place>}`;
  return null;
}
