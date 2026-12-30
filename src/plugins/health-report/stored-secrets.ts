// @ts-check

/**
 * The secrets the enabled plugins have stored, read where they are stored at this moment, so a check's words can have them taken out (HEY-591). Nothing read here is written anywhere.
 */
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import type { LoadResult } from "../activation/loader.types.ts";
import { messagingReport } from "../management/manage/target.ts";
import type { CatalogPlugin } from "../manifest.types.ts";
import { pluginNamed } from "../registry.ts";
import type { Failure } from "./health.types.ts";
import { fallbackOf, siblingsOf } from "./secret-place.ts";
import type { PlaceRead, PluginPlace, SecretSources, StoredSecrets } from "./stored-secrets.types.ts";

/** How long `security` may take before the value counts as unknown. */
const KEYCHAIN_MS = 5000;
/** `security find-generic-password` exits with this status when there is no such item (errSecItemNotFound). */
const NO_ITEM = 44;
/** The shortest line of a file of several lines that is taken out by itself: a shorter one is as likely a word of the check's own. */
const LINE_CHARACTERS = 16;

const UNKNOWN: PlaceRead = { values: [], unread: true };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads every place the enabled plugins keep a secret.
 * @param sources what names the places, and what reads them
 */
export async function storedSecrets(sources: SecretSources): Promise<StoredSecrets> {
  const read = await Promise.all(placesOf(sources).map(async ({ plugin, kind, place }) => ({ plugin, place, ...(kind === "path" ? fileValues(place, sources) : await keychainValues(place, sources)) })));
  return { values: read.flatMap(({ values }) => values), unread: Object.fromEntries(read.filter(({ unread }) => unread === true).map(({ plugin, place }) => [plugin, place])) };
}

/**
 * The places of every enabled plugin of the blocks, and of the messaging plugin.
 * @param sources what names the places
 * @param sources.catalog the plugins and their secret settings
 * @param sources.providers each reading of the host file
 * @param sources.blocks the blocks whose plugins are asked for checks
 * @param sources.messaging the messaging key
 */
function placesOf({ catalog, providers, blocks, messaging }: SecretSources): PluginPlace[] {
  const reports = [...providers.flatMap((one) => blocks.map((block) => one.blocks[block])), messagingReport(messaging)];
  const places = reports.flatMap((report) => {
    const plugin = report.enabled ? pluginNamed(catalog, report.provider) : undefined;
    return plugin === undefined ? [] : placesOfPlugin(plugin, report);
  });
  return new Map(places.map((found) => [JSON.stringify(found), found])).values().toArray();
}

/**
 * The places of `plugin`'s secrets as `report` configures it: what each secret setting names, else the place its command defaults to, unless the plugin reads a sibling instead.
 * @param plugin the enabled plugin
 * @param report the block it is configured in
 */
function placesOfPlugin(plugin: CatalogPlugin, report: BlockReport): PluginPlace[] {
  return Object.entries(plugin.settings).flatMap(([setting, entry]) => {
    const { secret: kind, setCommand } = entry;
    if (kind === undefined) return [];
    const named = namedPlaces(setting, report);
    const isReadElsewhere = siblingsOf(plugin, setting).some((sibling) => namedPlaces(sibling, report).length > 0);
    const fallback = isReadElsewhere ? null : fallbackOf(setCommand);
    const places = fallback !== null && named.length === 0 ? [fallback] : named;
    return places.map((place) => ({ plugin: plugin.name, kind, place }));
  });
}

/** The places the block of `report` names for the dotted `setting`: none, one, or one for each role. */
function namedPlaces(setting: string, report: BlockReport): string[] {
  const [first, ...inside] = setting.split(".");
  return valuesAt(report.settings[first]?.value, inside).filter((value): value is string => value !== "" && typeof value === "string");
}

/** What `value` holds at `parts`, where a part written `<name>` stands for every key there is. */
function valuesAt(value: unknown, parts: readonly string[]): unknown[] {
  if (parts.length === 0) return [value];
  if (!isObject(value)) return [];
  const [part, ...inside] = parts;
  const next = part.startsWith("<") ? Object.values(value) : [value[part]];
  return next.flatMap((held) => valuesAt(held, inside));
}

/**
 * What the file at `place` holds. A file that cannot be read holds nothing to take out: the check runs as the same user.
 * @param place the file's path, which may start `~`
 * @param sources what reads the file
 * @param sources.deps the plugins' own helpers, whose `readFile` reads it
 * @param sources.home the home folder `~` stands for
 */
function fileValues(place: string, { deps, home }: SecretSources): PlaceRead {
  const path = place === "~" || place.startsWith("~/") ? join(home, place.slice(1)) : place;
  try {
    return { values: valuesOfText(deps.readFile(path)) };
  } catch {
    return { values: [] };
  }
}

/** The stored `text` trimmed, and, when it has several lines, each long line of it too. */
function valuesOfText(text: string): string[] {
  const whole = text.trim();
  if (whole === "") return [];
  const lines = whole.split("\n").map((line) => line.trim());
  return lines.length === 1 ? [whole] : [whole, ...lines.filter((line) => line.length >= LINE_CHARACTERS)];
}

async function keychainValues(service: string, { deps, platform }: SecretSources): Promise<PlaceRead> {
  if (platform !== "darwin") return { values: [] };
  const asked = await attemptAsync(() => askKeychain(service, deps));
  return asked.ok ? asked.value : UNKNOWN;
}

async function askKeychain(service: string, { execAsync }: SecretSources["deps"]): Promise<PlaceRead> {
  const { status, stdout } = await execAsync("security", ["find-generic-password", "-s", service, "-w"], { timeoutMs: KEYCHAIN_MS });
  if (status === 0) return { values: valuesOfText(stdout) };
  return status === NO_ITEM ? { values: [] } : UNKNOWN;
}

/**
 * Takes each of `values` out of a sentence, the longest first, so one that begins with another leaves no rest.
 * @param values the stored secrets
 */
export const cutOut = (values: readonly string[]) => {
  const longestFirst = values.filter((value) => value !== "").toSorted((left, right) => right.length - left.length);
  return (text: string): string => {
    let said = text;
    for (const value of longestFirst) said = said.split(value).join("<redacted>");
    return said;
  };
};

/** What a check's words say instead, when the secret in `service` that may be in them is unknown. */
export const withheldWords = (service: string): Failure => ({ why: `its words are withheld: the Keychain service ${service} could not be read, so a secret in them could not be taken out`, fix: "unlock the Keychain, then read the plugins again" });

/**
 * The loader's refusals with the stored secrets cut out of why, or, for a plugin whose secret is unknown, with none of its words.
 * @param refusals the plugins the loader refused
 * @param stored what is stored now
 */
export function scrubbedRefusals(refusals: LoadResult["refusals"], stored: StoredSecrets): LoadResult["refusals"] {
  const scrub = cutOut(stored.values);
  return refusals.map((refusal) => {
    const service = stored.unread[refusal.plugin];
    return { ...refusal, why: service === undefined ? scrub(refusal.why) : withheldWords(service).why };
  });
}
