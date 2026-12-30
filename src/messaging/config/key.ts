/**
 * What the `messaging` key holds: its settings read and refused, by the keys core takes and the keys the named provider declares.
 */

import type { CatalogPlugin } from "../../plugins/manifest.types.ts";
import { blockSettings, defaultCatalog, pluginsOfConcern } from "../../plugins/registry.ts";
import type { KeyContext, MessagingOff, MessagingOn, Place, SecretAnchor } from "../config.types.ts";
import { readMilestonesPath, readOptionalSecretReference, readSecretReference } from "./file-references.ts";
import { describe, isObject, refusalAt, refuseUnknownKeys } from "./refusal.ts";
import { readSummary } from "./summary.ts";

/** The providers a configuration may name: the messaging plugins the registry holds that run on a host (a fake runs none), read from the catalog (A11-162). */
export const knownProviders = (): readonly string[] => hostPlugins().map(({ name }) => name);

/** The messaging plugins that run on a host. */
const hostPlugins = (): readonly CatalogPlugin[] => pluginsOfConcern(defaultCatalog(), "messaging").filter(({ where }) => where !== "fake");

/**
 * Core's own keys are these two and `CORE_MESSAGING_SETTINGS`. A PROVIDER BRINGS ITS OWN KEYS (HEY-70): beside core's, `messaging` takes what the named plugin's manifest declares and nothing else.
 * `tokenFile` and `chairmanFile` are required of a provider that declares them and `null` for one that does not (a voice keeps no secret). Its other keys reach it unread.
 */
const CORE_KEYS = ["provider", "enabled"];

/** Core's settings, beside the two keys that name the provider and switch it: they stay when `atomaut plugin` changes the provider. */
export const CORE_MESSAGING_SETTINGS: readonly string[] = ["summary", "milestones", "liveDelivery"];

/** The provider settings core reads itself, as confined paths. */
const FILE_KEYS = new Set(["tokenFile", "chairmanFile", "announcementsFile"]);

/** The recipients `liveDelivery` may name. `ceo`, the fallback, is never typed into mid-turn. */
const LIVE_RECIPIENTS: readonly string[] = ["liaison"];

/**
 * The messaging the key `holder` says, read in the `context` it is held in. A switched-off key is read in full first, so a malformed one is still refused by name and its plugin settings are kept for `enable`.
 * The key holds a plugin's settings, so `enabled` switches it as a provider block does.
 * @param holder the value of the `messaging` key as the file holds it
 * @param context where the key is held
 * @param context.place the file and dotted key a refusal names
 * @param context.home the home directory that anchors the secret directory
 * @param context.folders the project's checkout and settings folders, or null for a ticket-only host
 */
export function readKey(holder: unknown, context: KeyContext): MessagingOff | MessagingOn {
  if (!isObject(holder)) throw refusalAt(context.place, "", `it must be an object, not ${describe(holder)}`);
  const declared = declaredSettings(holder.provider);
  refuseUnknownKeys({ holder, allowed: new Set([...CORE_KEYS, ...CORE_MESSAGING_SETTINGS, ...declared]), place: context.place, where: "" });
  refuseNonBooleanEnabled(holder.enabled, context.place);
  const config = readOnConfig(holder, context, declared);
  return holder.enabled === false ? { enabled: false } : config;
}

function refuseNonBooleanEnabled(enabled: unknown, place: Place): void {
  if (enabled !== undefined && typeof enabled !== "boolean") {
    throw refusalAt(place, "enabled", `it must be true or false, not ${describe(enabled)}`);
  }
}

function readOnConfig(holder: Record<string, unknown>, { home, place, folders }: KeyContext, declared: string[]): MessagingOn {
  return {
    enabled: true,
    provider: readProvider(holder.provider, place),
    ...fileSettingsOf(holder, { home, place }, declared),
    summary: readSummary(holder.summary, place),
    milestones: readMilestonesPath(holder.milestones, folders, place),
    liveDelivery: readLiveDelivery(holder.liveDelivery, place),
    plugin: Object.fromEntries(declared.filter((name) => !FILE_KEYS.has(name) && holder[name] !== undefined).map((name) => [name, holder[name]])),
  };
}

function fileSettingsOf(holder: Record<string, unknown>, anchor: SecretAnchor, declared: string[]): Pick<MessagingOn, "tokenFile" | "chairmanFile" | "announcementsFile"> {
  return {
    tokenFile: declared.includes("tokenFile") ? readSecretReference(holder.tokenFile, "tokenFile", anchor) : null,
    chairmanFile: declared.includes("chairmanFile") ? readSecretReference(holder.chairmanFile, "chairmanFile", anchor) : null,
    announcementsFile: readOptionalSecretReference(holder.announcementsFile, "announcementsFile", anchor),
  };
}

/**
 * The settings the manifest of `provider` declares. For a name that is no provider, every provider's, so that a misspelt key is still the one named, and `readProvider` then
 * refuses the name.
 */
function declaredSettings(provider: unknown): string[] {
  const known = hostPlugins();
  const named = known.filter(({ name }) => name === provider);
  return [...new Set((named.length > 0 ? named : known).flatMap((plugin) => blockSettings(plugin)))];
}

function readProvider(provider: unknown, place: Place): string {
  if (typeof provider !== "string" || provider === "") {
    throw refusalAt(place, "provider", `it must be a non-empty string, not ${describe(provider)}`);
  }
  const known = knownProviders();
  if (!known.includes(provider)) {
    throw refusalAt(place, "provider", `\`${provider}\` is not a provider (known: ${known.join(", ")})`);
  }
  return provider;
}

/**
 * OPT-IN (HEY-69): an absent `value` is `[]`, and no seat is typed into mid-turn. Each name must be one of {@link LIVE_RECIPIENTS}; a refusal names
 * the file of `place`.
 */
function readLiveDelivery(value: unknown, place: Place): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw refusalAt(place, "liveDelivery", `it must be an array of recipient names, not ${describe(value)}`);
  }
  const unknown = value.find((name) => !LIVE_RECIPIENTS.includes(name));
  if (unknown !== undefined) {
    throw refusalAt(place, "liveDelivery", `${JSON.stringify(unknown)} takes no live delivery (known: ${LIVE_RECIPIENTS.join(", ")})`);
  }
  return value;
}
