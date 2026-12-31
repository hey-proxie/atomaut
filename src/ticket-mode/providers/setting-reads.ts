/**
 * The reading of one setting of a provider block: its value and the old key it is read from, and the report a block is read into.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ProviderBlock } from "../../plugins/concerns.ts";
import { TicketSettingsRefusalError } from "../settings/settings-refusal.ts";
import { DEFAULT_PROVIDER, isObject } from "./provider-naming.ts";
import type { Named } from "./provider-naming.types.ts";
import type { AliasRead, BlockReport, Choice, Found, Setting, Source } from "./setting-reads.types.ts";
export const isSameValue = (left: unknown, right: unknown): boolean => canonical(left) === canonical(right);

/**
 * A JSON value with its object keys sorted, so two values that hold the same entries are the same whatever order they were written in.
 * @param value the value to write
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).toSorted(compareCodeUnits).map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

/**
 * Two lists hold the same patterns, in whatever order.
 * @param left the first list
 * @param right the second list
 */
export const isSameList = (left: unknown, right: unknown): boolean => isSameValue(sortedCanonical(left), sortedCanonical(right));

/**
 * A list's items as canonical texts in code-unit order, so two lists of the same items are the same; any other value is kept as it is.
 * @param list the value to sort
 */
function sortedCanonical(list: unknown): unknown {
  return Array.isArray(list) ? [...list].map(canonical).toSorted(compareCodeUnits) : list;
}

export const found = (value: unknown, at: string): Found | undefined => (value === undefined ? undefined : { value, at });

/**
 * A setting the block holds, with no alias for it: its value at its own key, or none.
 * @param own the value at the block's own key, or none
 * @param at the block's own key, where the value is read from
 */
export const plain = (own: Found | undefined, at: string): Setting => own ?? { value: undefined, at };

/**
 * The block's own value of `name`, found at its key under `tickets.providers`.
 * @param value the block's value as the file holds it
 * @param block the block the setting is in
 * @param name the setting's name
 */
export const ownOf = (value: unknown, block: ProviderBlock, name: string): Found | undefined => found(isObject(value) ? value[name] : undefined, `tickets.providers.${block}.${name}`);

/**
 * Where a block's settings came from: the block when it has one, else an alias when it read one, else the default.
 * @param block the block's value, or none
 * @param read the old keys read so far
 */
export const sourceOf = (block: unknown, read: readonly AliasRead[]): Source => (block === undefined ? (read.length > 0 ? "aliases" : "default") : "block");

/**
 * A concern's default plugin, enabled: what a block that is missing, with no alias, is.
 * @param block the block whose default plugin it is
 */
export const defaultNamed = (block: ProviderBlock): Named => ({ provider: DEFAULT_PROVIDER[block], enabled: true });

/**
 * The report of one block.
 * @param named the plugin the block names
 * @param settings the block's settings
 * @param from where the settings came from
 */
export function reportOf(named: Named, settings: Record<string, Setting>, from: Source): BlockReport {
  return Object.freeze({ provider: named.provider, enabled: named.enabled, from, settings: Object.freeze(settings) });
}

/**
 * A setting from the block, else from the alias, else with no value at its own key. Both: the same value is stale, another value is refused by name.
 * @param options the setting's sources
 * @param options.own the value at the block's own key, or none
 * @param options.alias the value at the old key, or none
 * @param options.newAt the place the setting moves to
 * @param options.same compares the block's value with the old key's
 * @param read the old keys read so far, which this adds to
 */
export function choose({ own, alias, newAt, same = isSameValue }: Choice, read: AliasRead[]): Setting {
  if (own === undefined) return aliasOrNone({ alias, newAt }, read);
  if (alias === undefined) return own;
  if (!same(own.value, alias.value)) {
    throw new TicketSettingsRefusalError(alias.at, `and ${own.at} both name the same setting with different values, so one would be chosen silently: remove ${alias.at}, or make it match ${own.at}`);
  }
  read.push({ old: alias.at, new: newAt, stale: true });
  return own;
}

/**
 * A setting the block does not hold: the old key's value when there is one, read as an alias, else no value at its own key.
 * @param options the setting's sources
 * @param options.alias the value at the old key, or none
 * @param options.newAt the place the setting moves to
 * @param read the old keys read so far, which this adds to
 */
function aliasOrNone({ alias, newAt }: Pick<Choice, "alias" | "newAt">, read: AliasRead[]): Setting {
  if (alias === undefined) return { value: undefined, at: newAt };
  read.push({ old: alias.at, new: newAt, stale: false });
  return alias;
}
