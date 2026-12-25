// @ts-check
import { type ProviderBlock, providersOfText, PROVIDER_BLOCKS } from "../../ticket-mode/providers/providers.ts";
import type { TicketSettings } from "../../ticket-mode/settings/settings.ts";
import { type Check, failed, ok } from "./rows/check-row.ts";
import { agentOrgRepair, guardedRepair } from "./doctor-repair.ts";
import { type RepairSeams } from "./doctor-repair.types.ts";
import type { PluginRepairs, HostPlaceReading, Catalog, PluginDeps } from "../../plugins/manifest.ts";
import { type ConcernEntry, type PluginEntry, type PluginHealth, sectionPlugins, sectionHeader } from "../../plugins/health.ts";
import type { Concern } from "../../plugins/concerns.ts";
import type { DoctorDeps } from "./doctor-dependencies.types.ts";
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { enableReviewerCommand } from "../../ticket-mode/reviewer-port/concern-states.ts";
import { sourceWords, messagingPlaceWords, PROJECT_MESSAGING, type MessagingState } from "../../plugins/view.ts";
import { messagingHelpers } from "../../messaging/providers/plugin-helpers.ts";
import { corePolicy, reviewClaimIdentities } from "../../plugins/policy.ts";
import { publishingHelpers } from "../../plugins/publishing-helpers.ts";
import { coreRowsHelpers } from "../../plugins/active.ts";
import { readPluginHealth, toolVersionOf } from "../../plugins/health-read.ts";
import { hostText } from "./rows/host-file-rows.ts";

const PROVIDER_LABEL: Readonly<Record<ProviderBlock, string>> = {
  tracker: "tracker",
  codeHost: "code host",
  publish: "publisher",
  reviewer: "reviewer",
  exposure: "exposure",
};

/** What a concern does with its plugin disabled, in the words of a row's detail. */
const WITHOUT_PLUGIN: Readonly<Record<ProviderBlock, string>> = {
  tracker: "reads no tickets",
  codeHost: "reads no pull requests",
  publish: "publishes nothing",
  reviewer: "starts no reviewer",
  exposure: "serves the board on loopback only",
};

/**
 * What the publisher row adds when this machine publishes before review (`tickets.providers.publish.when`), so a person reading doctor sees that the channel hears of pull requests no reviewer has passed.
 *
 * @param settings the host's ticket settings, whose publish timing says when the channel hears of a run
 */
const publishWhenWords = (settings: TicketSettings): string => (settings.publishWhen === "awaiting-review" ? ", publishing a run once it awaits only its review (when: awaiting-review)" : "");

const pluginFailed = (plugin: string, why: string, fix: string): Check => failed(`plugin ${plugin}`, why, fix);

/**
 * What a plugin's rows repair with (A11-500): core's repairs, over this machine's seams, so a plugin's repair runs as a core row's does.
 *
 * @param seams this machine's repair seams: the agent-org runner, the guarded repairs, and the file moves and edits a repair uses
 */
const pluginRepairsOf = (seams: RepairSeams): PluginRepairs => ({
  agentOrg: (args, runs) => agentOrgRepair(seams, args, runs),
  guarded: guardedRepair,
  moveAside: seams.moveAside,
  editHostFile: seams.editHostFile,
  editProjectFile: seams.editProjectFile,
});

/**
 * The plugin a block names, if the concern has one in force: the one section its provider row summarises.
 *
 * @param concern the concern whose plugins are looked at
 */
const namedEntry = (concern: ConcernEntry): PluginEntry | undefined => concern.plugins.find((plugin) => plugin.enabled || plugin.installed);

/**
 * Rows under a section's header.
 *
 * @param section the header the rows sit under
 * @param rows the checks to put under it
 */
const under = (section: string, rows: readonly Check[]): Check[] => rows.map((row) => ({ ...row, section }));

const concernOf = (health: PluginHealth, concern: Concern): ConcernEntry => health.concerns.find((entry) => entry.concern === concern)!;

/** The machine checks a provider's row summarises beside its plugin's own rows. */
type Machine = Readonly<{ terminal: readonly Check[] }>;

type RowsSummary = (entry: PluginEntry | undefined, rows: readonly Check[]) => Check[];

/**
 * The registry's refusals, in a section of their own: they name no concern, so no plugin's section holds them.
 *
 * @param health the plugin health read for this run, which holds the registry's refusals
 */
const registrySection = (health: PluginHealth): Check[] => under("refused by the registry", health.refused.map(({ plugin, failure }) => pluginFailed(plugin, failure.why, failure.fix)));

/** Where the repository is, per `ask`: the host's `hostPlace` reading, or `no-project` when no project is declared, or the first line of the reading's failure. */
export async function placeReading(ask: { noProject: boolean; deps: DoctorDeps }): Promise<HostPlaceReading> {
  return ask.noProject ? { kind: "no-project" } : await ask.deps.hostPlace().catch((cause: unknown): HostPlaceReading => ({ kind: "unreadable", reason: String((cause as Error)?.message ?? cause).split("\n")[0] }));
}

/** The report's sections `ask`'s health and settings give: the health summary alone when there are no settings, else one section per atomaut plugin, in concern order (A11-163). */
export function sectionsOf(ask: { settings: TicketSettings | null; health: PluginHealth; terminal: readonly Check[]; deps: DoctorDeps }): Check[] {
  return ask.settings === null ? hostlessSections(ask.health) : pluginSections({ settings: ask.settings, health: ask.health, terminal: ask.terminal, deps: ask.deps });
}

/**
 * Every plugin section, in the order tracker, code host, publisher, reviewer, exposure, messaging, then what the registry refused.
 *
 * @param input the sections' inputs
 * @param input.settings the host's ticket settings
 * @param input.health the plugin health read for this run
 * @param input.terminal the terminal's checks, beside the exposure row
 * @param input.deps the doctor's dependencies
 */
function pluginSections(input: Readonly<{ settings: TicketSettings; health: PluginHealth; deps: DoctorDeps } & Machine>): Check[] {
  const { settings, health, deps } = input;
  const summarise = (block: ProviderBlock, checks: readonly Check[] = []) => (_entry: PluginEntry | undefined, rows: readonly Check[]): Check[] => [providerRow({ settings, block, wrapped: [...checks, ...rows], catalog: deps.agentOrgPlugins.catalog() })];
  return [
    ...concernSections(concernOf(health, "tracker"), summarise("tracker")), ...concernSections(concernOf(health, "codeHost"), summarise("codeHost")),
    ...concernSections(concernOf(health, "publisher"), summarise("publish")), ...concernSections(concernOf(health, "reviewer"), reviewerSummary(settings, deps, summarise)),
    ...concernSections(concernOf(health, "exposure"), summarise("exposure", input.terminal)), ...messagingSections(health),
    ...registrySection(health),
  ];
}

function reviewerSummary(settings: TicketSettings, deps: DoctorDeps, summarise: (block: ProviderBlock, machine?: readonly Check[]) => RowsSummary): RowsSummary {
  return (entry, rows) => {
    const starts = reviewerStartsCheck(settings, deps);
    return [...(starts === null ? [] : [starts]), ...summarise("reviewer", starts === null ? [] : [starts])(entry, rows)];
  };
}

/**
 * The `reviewer starts` row (A11-241): green while herdr refuses no start, red naming each pull request, its head, how many starts in a row it refused, and herdr's reason, which is the fix. Null where there is no reviewer to
 * start: the provider is none or switched off. The board tries again on every sweep, so a refusal that is mended elsewhere (a herdr upgrade, a codex trust entry) clears by itself.
 *
 * @param settings the host's ticket settings, which say whether a reviewer runs
 * @param deps the doctor's dependencies, including the reviewer refusals herdr gave
 */
function reviewerStartsCheck(settings: TicketSettings, deps: DoctorDeps): Check | null {
  const { provider, enabled } = settings.providers.blocks.reviewer;
  if (!enabled || provider === "none") return null;
  const refused = deps.reviewerRefusals(settings.stateDir);
  if (refused.length === 0) return ok("reviewer starts", "herdr has refused no reviewer start");
  const times = (count: number) => (count === 1 ? "once" : `${count} times`);
  const detail = refused.map(({ url, head, count, reason }) => `${pullLabel(url)} at ${head.slice(0, 8)} refused ${times(count)}: ${reason}`).join("; ");
  return failed("reviewer starts", detail, `${refused[0].reason}: fix what herdr says, and the board starts the reviewer again on its next sweep`);
}

/**
 * One check per provider (A11-144), named for it and its plugin and whether the plugin is disabled (A11-158), ok when every check it summarises passes. Its detail says where its settings came
 * from, so a block a machine does not have is said to take the default, and a disabled plugin says what the board does without it.
 * Reviews required and no reviewer to do them (none, or switched off) is a failure that names the command that puts one back (A11-161); not required, the machine says nothing more of it.
 *
 * @param input the row's inputs
 * @param input.settings the host's ticket settings
 * @param input.block the provider block the row is for
 * @param input.wrapped the checks the row summarises
 * @param input.catalog the plugin catalog, which names the command that switches a reviewer on
 */
function providerRow({ settings, block, wrapped, catalog }: Readonly<{ settings: TicketSettings; block: ProviderBlock; wrapped: readonly Check[]; catalog: Catalog }>): Check {
  const { provider, enabled } = settings.providers.blocks[block];
  const name = `${PROVIDER_LABEL[block]} (${provider}${enabled || provider === "none" ? "" : ", disabled"})`;
  if (block === "reviewer" && settings.reviewer === null && settings.reviewerRequired) {
    return failed(name, `reviews are required and the reviewer is off: ${WITHOUT_PLUGIN[block]}`, enableReviewerCommand(settings.providers, catalog));
  }
  if (!enabled && provider !== "none") return ok(name, `disabled: ${WITHOUT_PLUGIN[block]}`);
  const source = `${sourceWords(settings.providers, block)}${block === "publish" ? publishWhenWords(settings) : ""}`;
  const failing = wrapped.filter((check) => !check.ok);
  if (failing.length === 0) return ok(name, wrapped.length === 0 ? source : `${source}, and its checks pass`);
  return failed(name, `${source}: ${failing.map((check) => check.detail).join("; ")}`, failing[0].fix ?? "fix the check it summarises");
}

/**
 * One concern's sections, each plugin under a header that names the concern, the plugin, its state and contract and where its code lives. The plugin the block names is followed by the
 * concern's provider row, which summarises its checks and the machine checks that feed the same row; a disabled one says what the board does without it. A concern with no plugin
 * is `<concern>: none`, with its provider row. A plugin that failed has its FAIL row, named and with the fix.
 * A concern no plugin runs still has its row (the provider is none, or names a plugin the registry does not hold), whether or not another plugin of it failed.
 *
 * @param concern the concern whose sections are built
 * @param summary builds the provider row from the plugin it names and that plugin's rows
 * @param extra the checks the row summarises when no plugin runs; none by default
 */
function concernSections(concern: ConcernEntry, summary: (named: PluginEntry | undefined, rows: readonly Check[]) => Check[], extra: readonly Check[] = []): Check[] {
  const named = namedEntry(concern);
  const sections = sectionPlugins(concern).flatMap((entry) => {
    const rows = pluginRowsOf(entry);
    return under(sectionHeader(concern.label, entry), entry === named ? [...rows, ...summary(entry, rows)] : rows);
  });
  return named === undefined ? [...sections, ...under(`${concern.label}: none`, [...extra, ...summary(undefined, extra)])] : sections;
}

/**
 * A plugin's own rows: the checks it reported, then the row that says it failed, unless one of the checks already says it (a key that cannot be read says why `create` threw, with its own fix).
 *
 * @param entry the plugin's entry in the health read
 */
function pluginRowsOf(entry: PluginEntry): Check[] {
  const { failure } = entry;
  const said = failure !== null && entry.checks.some((check) => !check.ok && check.detail === failure.why);
  return [...entry.checks, ...(failure === null || said ? [] : [pluginFailed(entry.name, failure.why, failure.fix)])];
}

/**
 * The messaging section (A11-158, A11-162): what the project's `messaging` key says, and for a plugin that is on, the checks it declares, which its row summarises. Messaging is configured in
 * `project.json`'s `messaging` key (not a provider block); a key the messaging reader refuses is the row's failure.
 * A key that names a plugin the registry does not hold has no entry to fail: its refusal is the row.
 *
 * @param health the plugin health read for this run, which holds the messaging key and its checks
 */
function messagingSections(health: PluginHealth): Check[] {
  const { messaging, messagingFailure } = health;
  const named = namedEntry(concernOf(health, "messaging"));
  const unknown = named === undefined && messagingFailure !== null && messaging.provider !== null ? [pluginFailed(messaging.provider, messagingFailure.why, messagingFailure.fix)] : [];
  return concernSections(concernOf(health, "messaging"), (_entry, rows) => messagingSummary(messaging, rows), unknown);
}

function messagingSummary(messaging: MessagingState, rows: readonly Check[]): Check[] {
  if (messaging.provider === null) return [ok("messaging (none)", messaging.why)];
  const { provider } = messaging;
  if (!messaging.enabled) return [ok(`messaging (${provider}, disabled)`, "disabled: nothing is sent to the chairman and nothing is asked, and its settings are kept for `atomaut plugin enable`")];
  const failing = rows.filter((check) => !check.ok);
  const name = `messaging (${provider})`;
  const where = `configured in ${messagingPlaceWords(messaging.place ?? PROJECT_MESSAGING)}`;
  return [failing.length === 0 ? ok(name, rows.length === 0 ? where : `${where}, and its checks pass`)
    : failed(name, `${where}: ${failing.map((check) => check.detail).join("; ")}`, failing[0].fix ?? "fix the check it summarises")];
}

/**
 * The sections of a host file the reader refused: its row says why, and nothing of the plugins is built but the code host's, whose rows are shown as they always were, with no provider row
 * to summarise them. The registry's refusals are still said.
 *
 * @param health the plugin health read for this run
 */
function hostlessSections(health: PluginHealth): Check[] {
  const codeHost = concernOf(health, "codeHost").plugins.filter((plugin) => plugin.enabled || plugin.installed);
  return [...codeHost.flatMap(pluginRowsOf), ...messagingSections(health), ...registrySection(health)];
}

/**
 * The account of every atomaut plugin (A11-163), read once and drawn as the report's plugin sections: the same account the Settings page draws, so a failed plugin's reason and fix
 * are the page's word for word. A host file the reader refused cannot say which plugins it enables, and its row already says why; the code host's rows are shown all the same, for the
 * providers the file names or the defaults: they ran on whatever the host file said (the stacking extension is the person's own `gh` account's), and they are asked alone, since nothing
 * else of the plugins is built for a file that does not read. Nothing here prints a secret: a plugin's rows are its own.
 *
 * @param settings the host's ticket settings, or null when the host file was refused
 * @param deps the doctor's dependencies, including the plugin catalog and the repairs
 * @param place where the repository is, from the host's place reading
 */
export async function pluginHealthOf(settings: TicketSettings | null, deps: DoctorDeps, place: HostPlaceReading): Promise<PluginHealth> {
  const { catalog, load, messaging, messagingChecks } = deps.agentOrgPlugins;
  const pluginDeps: PluginDeps = { env: deps.env, stateDir: settings?.stateDir ?? "", log: () => undefined, fetch: deps.fetch, exec: deps.exec, execAsync: deps.execAsync ?? ((file, args, options) => Promise.resolve(deps.exec(file, args, options))), readFile: deps.readFile, mode: deps.mode, probe: deps.probe, messaging: messagingHelpers(),
    pick: settings?.pick ?? "assigned", dependencyEpic: settings?.dependencyEpic ?? null, clones: settings?.clones ?? {}, policy: corePolicy(undefined, settings === null ? [] : reviewClaimIdentities(settings)), publishing: publishingHelpers(), reviewing: deps.reviewing, rows: coreRowsHelpers, place: () => Promise.resolve(place),
    ...(deps.repairs === undefined ? {} : { repairs: pluginRepairsOf(deps.repairs) }), ...declarationFor(settings, place, deps) };
  return readPluginHealth({ catalog: catalog(), providers: settings?.providers ?? providersOfText(hostText(deps)), blocks: settings === null ? ["codeHost"] : PROVIDER_BLOCKS, deps: pluginDeps, load,
    version: versionOf(deps), messaging: { state: messaging, checks: messagingChecks } });
}

/** The release the plugins' account says: what the doctor's `toolVersion` answers, else this install's own. */
const versionOf = ({ toolVersion = toolVersionOf }: DoctorDeps): string => toolVersion();

/**
 * The declaration a plugin's rows read (HEY-8), from `declaredProject`, for `settings` of a host file that was accepted and whose `place` says it declares a project: any other host has none to check, and one
 * that cannot be read has its own row.
 */
function declarationFor(settings: TicketSettings | null, place: HostPlaceReading, { declaredProject }: DoctorDeps): Pick<PluginDeps, "declaredProject"> {
  if (settings === null || place.kind === "no-project" || declaredProject === undefined) return {};
  return { declaredProject: () => declaredProject().catch(() => null) };
}
