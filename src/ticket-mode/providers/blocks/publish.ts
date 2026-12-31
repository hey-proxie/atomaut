/** module: the `publish` provider block, and the old `tickets.publish` object read as its alias */
import { quoted } from "../../../plugins/management/rules.ts";
import { PUBLISH_WHEN } from "../../board-view/publish-when.ts";
import { TicketSettingsRefusalError } from "../../settings/settings-refusal.ts";
import { isObject, providerOf } from "../provider-naming.ts";
import type { NoPublisherInputs, PublishAliasInputs, ReadInputs, UnnamedPublishInputs } from "../providers.types.ts";
import { defaultNamed, isSameValue, ownOf, reportOf, sourceOf } from "../setting-reads.ts";
import type { AliasRead, BlockReport, Setting } from "../setting-reads.types.ts";

/** The settings a publisher takes, which a publisher plugin declares (`slack`'s manifest holds their schema entries): the reader validates them whichever plugin is named. */
const PUBLISH_SETTINGS = ["run", "model", "effort", "connectors"] as const;

/** The shape a publish block takes, named in each refusal of one. */
export const PUBLISHER_SHAPE = "must be { \"run\": \"<the publish run's instruction, naming {prs} and {dir}>\", \"model\": \"<optional, haiku>\", \"effort\": \"<optional, low>\", \"connectors\": [\"^mcp__...\"] }";

/**
 * `tickets.publish` is one object, and its presence is the `slack` provider: the old reading. A block names its own provider, so a block of `none` with
 * the old object is refused, and a block of `slack` with the same object is read as stale.
 * @param options the inputs of the read
 * @param options.block the `publish` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
export function publishOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const alias = isObject(tickets.publish) ? tickets.publish : undefined;
  if (alias === undefined && tickets.publish !== undefined) throw new TicketSettingsRefusalError("tickets.publish", PUBLISHER_SHAPE);
  const named = providerOf("publish", block, catalog);
  const when = { when: whenOf(block) };
  if (named === undefined) return unnamedPublishOf({ alias, when }, read);
  const own = isObject(block) ? block : {};
  if (named.provider === "none") return noPublisherOf({ block, own, alias, named, when }, read);
  const fromBlock = Object.fromEntries(PUBLISH_SETTINGS.filter((name) => own[name] !== undefined).map((name) => [name, own[name]]));
  if (alias !== undefined) readPublishAlias({ alias, fromBlock }, read);
  return reportOf(named, { ...fieldsOf(own, "tickets.providers.publish"), ...when }, sourceOf(block, read));
}

/**
 * The publish block with no plugin named: the default, or the old `tickets.publish` object read as the `slack` plugin.
 * @param options the old object and the `when` setting
 * @param options.alias the old `tickets.publish` object, or none
 * @param options.when the block's `when` setting
 * @param read the old keys read so far, which this adds to
 */
function unnamedPublishOf({ alias, when }: UnnamedPublishInputs, read: AliasRead[]): BlockReport {
  if (alias === undefined) return reportOf(defaultNamed("publish"), when, "default");
  read.push({ old: "tickets.publish", new: "tickets.providers.publish", stale: false });
  return reportOf({ provider: "slack", enabled: true }, { ...fieldsOf(alias, "tickets.publish"), ...when }, "aliases");
}

/**
 * The publish block that names provider `none`: no publish setting may be set beside it, nor the old object.
 * @param options the block and what it holds
 * @param options.block the `publish` block, as the file holds it
 * @param options.own the block's object
 * @param options.alias the old `tickets.publish` object, or none
 * @param options.named the plugin the block names
 * @param options.when the block's `when` setting
 * @param read the old keys read so far, which this reads from
 */
function noPublisherOf({ block, own, alias, named, when }: NoPublisherInputs, read: AliasRead[]): BlockReport {
  const stray = PUBLISH_SETTINGS.find((name) => own[name] !== undefined);
  if (stray !== undefined) throw new TicketSettingsRefusalError(`tickets.providers.publish.${stray}`, "does not apply under provider none, which publishes nothing");
  if (alias !== undefined) throw new TicketSettingsRefusalError("tickets.publish", "is set, but tickets.providers.publish names provider none: remove one of them");
  return reportOf(named, when, sourceOf(block, read));
}

/**
 * The old `tickets.publish` object beside a block of a plugin: only the four settings the old object held are compared, since a key the reader never took
 * beside them is not a second value of the same setting. Different values are refused by name, and the old key is read as stale when they match.
 * @param options the old object and the block's settings
 * @param options.alias the old `tickets.publish` object
 * @param options.fromBlock the publish settings the block holds
 * @param read the old keys read so far, which this adds to
 */
function readPublishAlias({ alias, fromBlock }: PublishAliasInputs, read: AliasRead[]): void {
  const fromAlias = Object.fromEntries(PUBLISH_SETTINGS.filter((name) => alias[name] !== undefined).map((name) => [name, alias[name]]));
  if (!isSameValue(fromBlock, fromAlias)) {
    throw new TicketSettingsRefusalError("tickets.publish", "and tickets.providers.publish both name the publish run with different values, so one would be chosen silently: remove tickets.publish, or make it match");
  }
  read.push({ old: "tickets.publish", new: "tickets.providers.publish", stale: true });
}

/**
 * The publish settings of an object, each at the key it was read from: `prefix` plus its name.
 * @param source the object the settings are in
 * @param prefix the key the object is read from, which each setting's key starts with
 */
function fieldsOf(source: Record<string, unknown>, prefix: string): Record<string, Setting> {
  return Object.fromEntries(PUBLISH_SETTINGS.map((name) => [name, { value: source[name], at: `${prefix}.${name}` }]));
}

/**
 * The publisher's `when`: one of {@link PUBLISH_WHEN} the block holds, or none. Refused by name for any other value.
 * @param block the `publish` block, as the file holds it
 */
function whenOf(block: unknown): Setting {
  const when = ownOf(block, "publish", "when") ?? { value: undefined, at: "tickets.providers.publish.when" };
  if (when.value !== undefined && PUBLISH_WHEN.every((value) => value !== when.value)) throw new TicketSettingsRefusalError(when.at, `must be one of ${quoted(PUBLISH_WHEN)}, not ${JSON.stringify(when.value)}`);
  return when;
}
