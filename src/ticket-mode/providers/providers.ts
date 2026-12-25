/**
 * module: ticket mode's provider blocks -- the named blocks under `tickets.providers`, which plugin each concern uses, its own settings, and the old keys that still stand for them (A11-144, A11-158)
 *
 * A CONCERN IS A BLOCK, AND A BLOCK NAMES ITS PLUGIN. `tracker` is the tracker (`linear`), `codeHost` the code host (`github`), `publish` what a person's
 * chosen pull requests are announced with (`slack`, or `none`), `reviewer` the reviewer (`atomic`, or `none`) and `exposure` where the board and the
 * worker terminal are served (`local`, or `tailscale`). Since A11-158 the block is an AGENT-ORG PLUGIN's config (not a Claude plugin: `tickets.plugins` is those):
 * `provider` names a plugin of the registry (`src/plugins/registry.ts`) whose concern is the block's, `enabled` turns it off without forgetting its settings (absent
 * is true, so no host file changed), and the rest are the plugin's declared settings. A plugin the catalog does not hold is refused by name, and so is a setting
 * it does not declare.
 *
 * ONE PLUGIN PER CONCERN. A block names one plugin, so at most one is enabled for a concern. Exactly one tracker and one code host must be enabled: `enabled: false`
 * on either is refused by name. For the publisher, the reviewer and the exposure, `enabled: false` reads as no plugin (`none`, no reviewer, loopback only).
 *
 * A PLUGIN THE LOADER WOULD REFUSE IS REFUSED HERE, AT START. A contract major this atomaut does not read, and (while core still runs a concern's built-in) any plugin
 * but that built-in, are refused naming the plugin and the fix, so a host file never says one thing while core does another.
 *
 * EACH PROVIDER READS ITS OWN BLOCK, AND ITS OWN ALIASES. An alias is an old key this release still reads for a setting of a block (A11-143
 * Decision 6); `doctor --fix` moves it. A block wins over an alias. Both naming a setting with the SAME value reads the alias as stale; with
 * DIFFERENT values the file is refused naming both keys, because choosing one silently would change behaviour. A missing block with no alias is the
 * provider's default, and it is reported as `default`, so doctor can say so.
 *
 * PURE: the caller passes the parsed host file, and nothing is read here. Each setting comes back as its RAW value and the key it was read from, so
 * the validators in `settings.ts` check it under the name the person wrote, and so a refusal names where the bad value is.
 */
import { TicketSettingsRefusal } from "../settings/settings-refusal.ts";
import { knownHostFile } from "../settings/unknown-settings.ts";
import { PROVIDER_BLOCKS, type ProviderBlock } from "../../plugins/concerns.ts";
import type { Catalog } from "../../plugins/manifest.ts";
import { blockSettings, defaultCatalog, isTrackerConnector, pluginNamed } from "../../plugins/registry.ts";
import { quoted } from "../../plugins/rules.ts";
import { PUBLISH_WHEN } from "../board-view/publish-when.ts";
import { isObject, type Named, providerOf } from "./provider-naming.ts";
import { type AliasRead, type BlockReport, choose, defaultNamed, found, type Found, ownOf, plain, reportOf, sameList, sameValue, type Setting, sourceOf } from "./setting-reads.ts";
export type { AliasRead, BlockReport, Setting, Source } from "./setting-reads.ts";

export { PROVIDER_BLOCKS, type ProviderBlock };
export { choosable, concernSettingsOf, DEFAULT_PROVIDER } from "./provider-naming.ts";

/**
 * The release that refuses the old keys by name (A11-143 Decision 6): until it, each old key is read as an alias. The next release sets this to its own
 * version and removes the alias reads; this release only records the version.
 */
export const ALIASES_REFUSED_FROM = "0.263.0";

/** The settings a publisher takes, which a publisher plugin declares (`slack`'s manifest holds their schema entries): the reader validates them whichever plugin is named. */
const PUBLISH_SETTINGS = ["run", "model", "effort", "connectors"] as const;

/**
 * Whether the block runs a plugin: it names one, and it is enabled. The board's nullable settings (`publish`, `reviewer`, `serve`) are null when this is false.
 * @param report the block's report
 */
export const isActive = (report: BlockReport): boolean => report.enabled && report.provider !== "none";

/** Every block, and every old key the file still reads. */
export type Providers = Readonly<{ blocks: Readonly<Record<ProviderBlock, BlockReport>>; aliases: readonly AliasRead[] }>;

/** The shape a publish block takes, named in each refusal of one. */
export const PUBLISHER_SHAPE = "must be { \"run\": \"<the publish run's instruction, naming {prs} and {dir}>\", \"model\": \"<optional, haiku>\", \"effort\": \"<optional, low>\", \"connectors\": [\"^mcp__...\"] }";

/**
 * The providers a host file's text names, read LEASHED: text that is missing, is not JSON or is refused by {@link resolveProviders} is the defaults. For a caller that acts on
 * the plugins a machine has whether or not its host file reads as ticket settings (doctor shows the code host's rows, and update keeps its extension), as they always did.
 * @param text the host file's text, or none when there is no file
 * @param catalog the registry the plugins are named in
 */
export function providersOfText(text: string | null, catalog: Catalog = defaultCatalog()): Providers {
  try {
    return resolveKnownProviders(JSON.parse(text ?? "{}"), catalog);
  } catch {
    return resolveProviders({}, catalog);
  }
}

/**
 * {@link resolveProviders} of the host file without the settings this version does not know (HEY-399): what a command or the board runs on. `doctor` and `config` read strictly.
 * @param host the parsed host file
 * @param catalog the registry the plugins are named in
 */
export function resolveKnownProviders(host: unknown, catalog: Catalog = defaultCatalog()): Providers {
  return resolveProviders(knownHostFile(host, catalog).host, catalog);
}

/**
 * Each block's plugin and settings, and each old key still read, from the parsed host file. PURE: the caller reads and parses the file, and `catalog` is the
 * registry's (this checkout's, unless a test passes its own). Refused by name: a block that is not one of the five, a plugin that is not one of its concern's, one
 * whose contract major this atomaut does not read, one core is pinned off, a setting its plugin does not declare, `enabled: false` on the tracker or the code
 * host, and a block and an alias that name one setting with different values.
 * @param host the parsed host file
 * @param catalog the registry the plugins are named in
 */
export function resolveProviders(host: unknown, catalog: Catalog = defaultCatalog()): Providers {
  const root = isObject(host) ? host : {};
  const tickets = isObject(root.tickets) ? root.tickets : {};
  const read: AliasRead[] = [];
  const reports = reportsOf({ root, tickets, blocks: blocksOf(tickets), read, catalog });
  return Object.freeze({ blocks: Object.freeze(reports), aliases: Object.freeze(read) });
}

/** The inputs of the five blocks' reads: the host file's root and tickets, its blocks, the old keys read so far, and the registry. */
type ReportsInputs = Readonly<{ root: Record<string, unknown>; tickets: Record<string, unknown>; blocks: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/**
 * The reports of the five blocks, each read in turn: the old keys are read in the order the blocks are listed here.
 * @param options the inputs of the five reads
 * @param options.root the host file's root
 * @param options.tickets the host file's tickets
 * @param options.blocks the blocks under `tickets.providers`, by name
 * @param options.read the old keys read so far, which the reads add to
 * @param options.catalog the registry the plugins are named in
 */
function reportsOf({ root, tickets, blocks, read, catalog }: ReportsInputs): Record<ProviderBlock, BlockReport> {
  return {
    tracker: trackerOf({ block: blocks.tracker, tickets, read, catalog }),
    codeHost: codeHostOf({ block: blocks.codeHost, root, read, catalog }),
    publish: publishOf({ block: blocks.publish, tickets, read, catalog }),
    reviewer: reviewerOf({ block: blocks.reviewer, tickets, read, catalog }),
    exposure: exposureOf({ block: blocks.exposure, tickets, read, catalog }),
  };
}

/** The inputs of a block's read: the block's value, the host file's tickets, the old keys read so far, and the registry. */
type ReadInputs = Readonly<{ block: unknown; tickets: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/**
 * The exposure block: where the board and the worker terminal are served. `tickets.serve` and the old keys beside it are read as its aliases.
 * @param options the inputs of the read
 * @param options.block the `exposure` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
function exposureOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const serve = serveOf(tickets);
  const named = exposureNamed({ given: providerOf("exposure", block, catalog), serve, read });
  const own = (name: string) => ownOf(block, "exposure", name);
  const settings: Record<string, Setting> = {
    port: choose({ own: own("port"), alias: found(tickets.port, "tickets.port"), newAt: "tickets.providers.exposure.port" }, read),
    uiPort: choose({ own: own("uiPort"), alias: found(tickets.uiPort, "tickets.uiPort"), newAt: "tickets.providers.exposure.uiPort" }, read),
    terminal: choose({ own: own("terminal"), alias: found(tickets.terminal, "tickets.terminal"), newAt: "tickets.providers.exposure.terminal" }, read),
  };
  settings.tailnetPorts = tailnetOf({ named, tickets, own, read });
  return reportOf(named, settings, sourceOf(block, read));
}

/**
 * The old `tickets.serve`, which must be `tailscale` or absent.
 * @param tickets the host file's tickets
 */
function serveOf(tickets: Record<string, unknown>): Found | undefined {
  const serve = found(tickets.serve, "tickets.serve");
  if (serve !== undefined && serve.value !== "tailscale") {
    throw new TicketSettingsRefusal("tickets.serve", `must be "tailscale", or absent to serve the board on loopback only, not ${JSON.stringify(serve.value)}`);
  }
  return serve;
}

/** The inputs of the exposure's plugin: the plugin its block names, the old `tickets.serve`, and the old keys read so far. */
type ExposureNamingInputs = Readonly<{ given: Named | undefined; serve: Found | undefined; read: AliasRead[] }>;

/**
 * The plugin the exposure block names: its own, or, with no block, the one `tickets.serve` stands for.
 * @param options the inputs of the naming
 * @param options.given the plugin the block names, or none when there is no block
 * @param options.serve the old `tickets.serve`, or none
 * @param options.read the old keys read so far, which this adds to
 */
function exposureNamed({ given, serve, read }: ExposureNamingInputs): Named {
  if (given === undefined) return namedWithoutBlock(serve, read);
  if (serve !== undefined && given.provider !== "tailscale") {
    throw new TicketSettingsRefusal("tickets.serve", "is set, but tickets.providers.exposure names provider local: remove one of them");
  }
  if (serve !== undefined) read.push({ old: "tickets.serve", new: "tickets.providers.exposure.provider", stale: true });
  return given;
}

/**
 * The exposure's plugin when its block is absent: `tailscale` when `tickets.serve` is set, else the default.
 * @param serve the old `tickets.serve`, or none
 * @param read the old keys read so far, which this adds to
 */
function namedWithoutBlock(serve: Found | undefined, read: AliasRead[]): Named {
  if (serve === undefined) return defaultNamed("exposure");
  read.push({ old: "tickets.serve", new: "tickets.providers.exposure.provider", stale: false });
  return { provider: "tailscale", enabled: true };
}

/** The inputs of the exposure's `tailnetPorts`: its plugin, the host file's tickets, the block's own settings and the old keys read so far. */
type TailnetInputs = Readonly<{ named: Named; tickets: Record<string, unknown>; own: (name: string) => Found | undefined; read: AliasRead[] }>;

/**
 * The exposure's `tailnetPorts`: read only with `tailscale`, and refused by name with another plugin when the block or `tickets.servePorts` sets it.
 * @param options the inputs of the setting
 * @param options.named the plugin the exposure names
 * @param options.tickets the host file's tickets
 * @param options.own reads a setting of the exposure block by name
 * @param options.read the old keys read so far, which this adds to
 */
function tailnetOf({ named, tickets, own, read }: TailnetInputs): Setting {
  if (named.provider !== "tailscale") return unnamedTailnetOf(own, tickets);
  return choose({ own: own("tailnetPorts"), alias: found(tickets.servePorts, "tickets.servePorts"), newAt: "tickets.providers.exposure.tailnetPorts" }, read);
}

/**
 * The exposure's `tailnetPorts` when no tailscale plugin is named: refused by name when the block or `tickets.servePorts` sets it.
 * @param own reads a setting of the exposure block by name
 * @param tickets the host file's tickets
 */
function unnamedTailnetOf(own: (name: string) => Found | undefined, tickets: Record<string, unknown>): Setting {
  const tailnet = own("tailnetPorts");
  if (tailnet !== undefined) throw new TicketSettingsRefusal(tailnet.at, "is read only with provider tailscale, which this block does not name");
  if (tickets.servePorts !== undefined) {
    throw new TicketSettingsRefusal("tickets.servePorts", "is read only with a tailscale exposure, which is not named");
  }
  return { value: undefined, at: "tickets.providers.exposure.tailnetPorts" };
}

/**
 * The reviewer block: its plugin, that plugin's own settings, its `required`, and the old `tickets.reviewer` key read as its `atomic` alias.
 * @param options the inputs of the read
 * @param options.block the `reviewer` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
function reviewerOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const named = providerOf("reviewer", block, catalog);
  const alias = reviewerAliasOf(tickets);
  const { provider } = named ?? defaultNamed("reviewer");
  const settings = { ...ownSettingsOf({ block: "reviewer", value: block, provider }, catalog), required: requiredOf(block) };
  if (named === undefined) return unnamedReviewerOf({ alias, settings }, read);
  if (alias !== undefined) {
    if (named.provider !== "atomic") throw new TicketSettingsRefusal("tickets.reviewer", "is set, but tickets.providers.reviewer names provider none: remove one of them");
    read.push({ old: "tickets.reviewer", new: "tickets.providers.reviewer", stale: true });
  }
  return reportOf(named, settings, sourceOf(block, read));
}

/**
 * The old `tickets.reviewer`, which must be `atomic` or absent.
 * @param tickets the host file's tickets
 */
function reviewerAliasOf(tickets: Record<string, unknown>): "atomic" | undefined {
  const alias = tickets.reviewer;
  if (alias !== undefined && alias !== "atomic") throw new TicketSettingsRefusal("tickets.reviewer", `must be "atomic" or absent, not ${JSON.stringify(alias)}`);
  return alias;
}

/**
 * The reviewer block with no plugin named: the default, or the old `tickets.reviewer` key read as its `atomic` alias.
 * @param options the reviewer's value and settings
 * @param options.alias the old `tickets.reviewer`, or none
 * @param options.settings the block's settings
 * @param read the old keys read so far, which this adds to
 */
function unnamedReviewerOf({ alias, settings }: { alias: unknown; settings: Record<string, Setting> }, read: AliasRead[]): BlockReport {
  if (alias === undefined) return reportOf(defaultNamed("reviewer"), settings, "default");
  read.push({ old: "tickets.reviewer", new: "tickets.providers.reviewer", stale: false });
  return reportOf({ provider: "atomic", enabled: true }, settings, "aliases");
}

/**
 * The reviewer's `required`: a true or false the block holds, or none. Refused by name for any other value.
 * @param block the `reviewer` block, as the file holds it
 */
function requiredOf(block: unknown): Setting {
  const required = ownOf(block, "reviewer", "required") ?? { value: undefined, at: "tickets.providers.reviewer.required" };
  if (required.value !== undefined && typeof required.value !== "boolean") throw new TicketSettingsRefusal(required.at, `must be true or false, not ${JSON.stringify(required.value)}`);
  return required;
}

/**
 * `tickets.publish` is one object, and its presence is the `slack` provider: the old reading. A block names its own provider, so a block of `none` with
 * the old object is refused, and a block of `slack` with the same object is read as stale.
 * @param options the inputs of the read
 * @param options.block the `publish` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
function publishOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const alias = isObject(tickets.publish) ? tickets.publish : undefined;
  if (tickets.publish !== undefined && alias === undefined) throw new TicketSettingsRefusal("tickets.publish", PUBLISHER_SHAPE);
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
function unnamedPublishOf({ alias, when }: { alias: Record<string, unknown> | undefined; when: Record<string, Setting> }, read: AliasRead[]): BlockReport {
  if (alias === undefined) return reportOf(defaultNamed("publish"), when, "default");
  read.push({ old: "tickets.publish", new: "tickets.providers.publish", stale: false });
  return reportOf({ provider: "slack", enabled: true }, { ...fieldsOf(alias, "tickets.publish"), ...when }, "aliases");
}

/** The inputs of a publish block that names provider `none`: the block, its object, the old object, the plugin and the `when` setting. */
type NoPublisherInputs = Readonly<{ block: unknown; own: Record<string, unknown>; alias: Record<string, unknown> | undefined; named: Named; when: Record<string, Setting> }>;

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
  if (stray !== undefined) throw new TicketSettingsRefusal(`tickets.providers.publish.${stray}`, "does not apply under provider none, which publishes nothing");
  if (alias !== undefined) throw new TicketSettingsRefusal("tickets.publish", "is set, but tickets.providers.publish names provider none: remove one of them");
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
function readPublishAlias({ alias, fromBlock }: { alias: Record<string, unknown>; fromBlock: Record<string, unknown> }, read: AliasRead[]): void {
  const fromAlias = Object.fromEntries(PUBLISH_SETTINGS.filter((name) => alias[name] !== undefined).map((name) => [name, alias[name]]));
  if (!sameValue(fromBlock, fromAlias)) {
    throw new TicketSettingsRefusal("tickets.publish", "and tickets.providers.publish both name the publish run with different values, so one would be chosen silently: remove tickets.publish, or make it match");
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
  if (when.value !== undefined && !PUBLISH_WHEN.some((value) => value === when.value)) throw new TicketSettingsRefusal(when.at, `must be one of ${quoted(PUBLISH_WHEN)}, not ${JSON.stringify(when.value)}`);
  return when;
}

/** The inputs of the code host's read: the block's value, the host file's root, the old keys read so far, and the registry. */
type CodeHostInputs = Readonly<{ block: unknown; root: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/**
 * The code host block. A `github` that is not an object is refused by the strict host reader, which reads the whole file, and not here: ticket settings ignore it.
 * @param options the inputs of the read
 * @param options.block the `codeHost` block, as the file holds it
 * @param options.root the host file's root, where `github` and `gh` are read
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
function codeHostOf({ block, root, read, catalog }: CodeHostInputs): BlockReport {
  const provider = providerOf("codeHost", block, catalog) ?? defaultNamed("codeHost");
  const own = (name: string) => ownOf(block, "codeHost", name);
  const github = isObject(root.github) ? root.github : {};
  const settings = {
    identity: choose({ own: own("identity"), alias: found(github.identity, "github.identity"), newAt: "tickets.providers.codeHost.identity" }, read),
    gh: choose({ own: ownOf(block, "codeHost", "gh"), alias: found(root.gh, "gh"), newAt: "tickets.providers.codeHost.gh" }, read),
    stack: plain(own("stack"), "tickets.providers.codeHost.stack"),
  };
  return reportOf(provider, settings, sourceOf(block, read));
}

/**
 * The tracker block: its plugin, and its settings read from the block, or from the old keys under `tickets`.
 * @param options the inputs of the read
 * @param options.block the `tracker` block, as the file holds it
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
function trackerOf({ block, tickets, read, catalog }: ReadInputs): BlockReport {
  const provider = providerOf("tracker", block, catalog) ?? defaultNamed("tracker");
  const own = (name: string) => ownOf(block, "tracker", name);
  return reportOf(provider, {
    ...trackerKeyOf({ provider, own, tickets, read, catalog }),
    connectors: choose({ own: own("connectors"), alias: connectorsAliasOf(tickets, catalog), newAt: "tickets.providers.tracker.connectors", same: sameList }, read),
    workingState: choose({ own: own("workingState"), alias: found(tickets.workingState, "tickets.workingState"), newAt: "tickets.providers.tracker.workingState" }, read),
    plannedState: choose({ own: own("plannedState"), alias: plannerStateOf(tickets), newAt: "tickets.providers.tracker.plannedState" }, read),
    takenStates: plain(own("takenStates"), "tickets.providers.tracker.takenStates"),
    ...ownSettingsOf({ block: "tracker", value: block, provider: provider.provider }, catalog),
  }, sourceOf(block, read));
}

/** The inputs of the tracker's `key`: its plugin, the block's own settings, the host file's tickets, the old keys read so far and the registry. */
type TrackerKeyInputs = Readonly<{ provider: Named; own: (name: string) => Found | undefined; tickets: Record<string, unknown>; read: AliasRead[]; catalog: Catalog }>;

/**
 * `key`, and its old key `tickets.linearKey`, are read only for a tracker that declares `key` (Linear). Another keeps its secret under its own name (GitHub
 * Issues' `token`), so a host moved from Linear that still holds `tickets.linearKey` is not offered a move of it into a block that refuses `key` (A11-447).
 * @param options the inputs of the setting
 * @param options.provider the plugin the tracker names
 * @param options.own reads a setting of the tracker block by name
 * @param options.tickets the host file's tickets
 * @param options.read the old keys read so far, which this adds to
 * @param options.catalog the registry the plugins are named in
 */
function trackerKeyOf({ provider, own, tickets, read, catalog }: TrackerKeyInputs): Record<string, Setting> {
  const declaresKey = blockSettings(pluginNamed(catalog, provider.provider) ?? { settings: {} }).includes("key");
  if (!declaresKey) return {};
  return { key: choose({ own: own("key"), alias: found(tickets.linearKey, "tickets.linearKey"), newAt: "tickets.providers.tracker.key" }, read) };
}

/**
 * The old `tickets.connectors` patterns that name a tracker connector, read as the alias of the tracker's `connectors` when there are any.
 * @param tickets the host file's tickets
 * @param catalog the registry the connectors are looked up in
 */
function connectorsAliasOf(tickets: Record<string, unknown>, catalog: Catalog): Found | undefined {
  const trackers = Array.isArray(tickets.connectors) ? tickets.connectors.filter((pattern) => isTrackerConnector(catalog, pattern)) : [];
  return trackers.length > 0 ? found(trackers, "tickets.connectors") : undefined;
}

/**
 * The old `tickets.planner.state`, read as the alias of the tracker's `plannedState`.
 * @param tickets the host file's tickets
 */
function plannerStateOf(tickets: Record<string, unknown>): Found | undefined {
  return found(isObject(tickets.planner) ? tickets.planner.state : undefined, "tickets.planner.state");
}

/** The settings of a plugin that its block does not read by name: its block, the block's value as the file holds it, and the plugin. */
type OwnSettingsInputs = Readonly<{ block: ProviderBlock; value: unknown; provider: string }>;

/** The tracker's settings that core reads by name, each with its old key. */
const READ_BY_NAME = new Set(["key", "connectors", "workingState", "plannedState", "takenStates"]);

/**
 * The settings a plugin declares beyond those its block reads by name: each at its own key in the block, so the plugin is given them (a plugin's `create` reads only its block).
 * @param options the plugin and its block
 * @param options.block the block the plugin is named in
 * @param options.value the block's value, as the file holds it
 * @param options.provider the plugin's name
 * @param catalog the registry the plugin is looked up in
 */
function ownSettingsOf({ block, value, provider }: OwnSettingsInputs, catalog: Catalog): Record<string, Setting> {
  const declared = blockSettings(pluginNamed(catalog, provider) ?? { settings: {} }).filter((name) => !READ_BY_NAME.has(name));
  return Object.fromEntries(declared.map((name) => [name, plain(ownOf(value, block, name), `tickets.providers.${block}.${name}`)]));
}

/**
 * The blocks under `tickets`, refused by name when one is not a block of this release.
 * @param tickets the host file's tickets
 */
function blocksOf(tickets: Record<string, unknown>): Record<string, unknown> {
  const providers = tickets.providers;
  if (providers === undefined) return {};
  if (!isObject(providers)) {
    throw new TicketSettingsRefusal("tickets.providers", "must be an object of named blocks, such as { \"tracker\": { \"provider\": \"linear\" } }");
  }
  refuseUnknownBlocks(providers);
  return providers;
}

/**
 * Refuse by name each key of `tickets.providers` that is not one of the five blocks.
 * @param providers the blocks under `tickets.providers`, by name
 */
function refuseUnknownBlocks(providers: Record<string, unknown>): void {
  for (const name of Object.keys(providers)) {
    if (!(PROVIDER_BLOCKS as readonly string[]).includes(name)) {
      throw new TicketSettingsRefusal(`tickets.providers.${name}`, `is not a provider block: the blocks are ${PROVIDER_BLOCKS.join(", ")}`);
    }
  }
}
