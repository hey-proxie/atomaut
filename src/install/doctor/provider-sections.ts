// @ts-check
import { attempt, messageOf } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import { messagingHelpers } from "../../messaging/providers/plugin-helpers.ts";
import { coreRowsHelpers } from "../../plugins/active.ts";
import type { Concern } from "../../plugins/concerns.ts";
import { corePolicy, reviewClaimIdentities } from "../../plugins/handed-to-plugins/policy.ts";
import { publishingHelpers } from "../../plugins/handed-to-plugins/publishing-helpers.ts";
import { sectionHeader, sectionPlugins } from "../../plugins/health-report/health.ts";
import type { ConcernEntry, PluginEntry, PluginHealth } from "../../plugins/health-report/health.types.ts";
import { readPluginHealth, toolVersionOf } from "../../plugins/health-report/health-read.ts";
import { messagingPlaceWords, PROJECT_MESSAGING, sourceWords } from "../../plugins/management/view.ts";
import type { MessagingState } from "../../plugins/management/view.types.ts";
import type { PluginDependencies } from "../../plugins/manifest.ts";
import type { HostPlaceReading, PluginRepairs } from "../../plugins/manifest/doctor.types.ts";
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import type { ProviderBlock } from "../../ticket-mode/providers/providers.ts";
import { PROVIDER_BLOCKS, providersOfText } from "../../ticket-mode/providers/providers.ts";
import { enableReviewerCommand } from "../../ticket-mode/reviewer-port/concern-states.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { RepairSeams } from "./doctor-repair.types.ts";
import { agentOrgRepair, guardedRepair } from "./doctor-repair/repair-makers.ts";
import type { BlockSummariser, ConcernSummary, PlaceAsk, PluginSectionsInput, ProviderRowInput, RowsSummary, SectionsAsk } from "./provider-sections.types.ts";
import { failed, ok } from "./rows/check-row.ts";
import type { Check } from "./rows/check-row.types.ts";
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
  agentOrg: (arguments_, runs) => agentOrgRepair(seams, arguments_, runs),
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

const concernOf = (health: PluginHealth, concern: Concern): ConcernEntry => present(health.concerns.find((entry) => entry.concern === concern), "the plugin health of the concern");

/**
 * The registry's refusals, in a section of their own: they name no concern, so no plugin's section holds them.
 *
 * @param health the plugin health read for this run, which holds the registry's refusals
 */
const registrySection = (health: PluginHealth): Check[] => under("refused by the registry", health.refused.map(({ plugin, failure }) => pluginFailed(plugin, failure.why, failure.fix)));

/** Where the repository is, per `ask`: the host's `hostPlace` reading, or `no-project` when no project is declared, or the first line of the reading's failure. */
export async function placeReading(ask: PlaceAsk): Promise<HostPlaceReading> {
  return ask.noProject ? { kind: "no-project" } : await placeOfHost(ask.deps);
}

/**
 * The host's place reading, or the first line of the reason it cannot be read.
 * @param dependencies the doctor's dependencies, whose place reading is asked
 */
async function placeOfHost(dependencies: DoctorDependencies): Promise<HostPlaceReading> {
  try {
    return await dependencies.hostPlace();
  } catch (error) {
    return { kind: "unreadable", reason: String((error as Error)?.message ?? error).split("\n", 1)[0] };
  }
}

/** The report's sections `ask`'s health and settings give: the health summary alone when there are no settings, else one section per atomaut plugin, in concern order (A11-163). */
export function sectionsOf(ask: SectionsAsk): Check[] {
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
function pluginSections(input: PluginSectionsInput): Check[] {
  const { settings, health, deps } = input;
  const summarise = (block: ProviderBlock, checks: readonly Check[] = []) => (_entry: PluginEntry | undefined, rows: readonly Check[]): Check[] => [providerRow({ settings, block, wrapped: [...checks, ...rows], catalog: deps.agentOrgPlugins.catalog() })];
  return [
    ...concernSections(concernOf(health, "tracker"), summarise("tracker")), ...concernSections(concernOf(health, "codeHost"), summarise("codeHost")),
    ...concernSections(concernOf(health, "publisher"), summarise("publish")), ...concernSections(concernOf(health, "reviewer"), reviewerSummary(settings, deps, summarise)),
    ...concernSections(concernOf(health, "exposure"), summarise("exposure", input.terminal)), ...messagingSections(health),
    ...registrySection(health),
  ];
}

function reviewerSummary(settings: TicketSettings, dependencies: DoctorDependencies, summarise: BlockSummariser): RowsSummary {
  return (entry, rows) => {
    const starts = reviewerStartsCheck(settings, dependencies);
    return [...(starts === null ? [] : [starts]), ...summarise("reviewer", starts === null ? [] : [starts])(entry, rows)];
  };
}

/**
 * The `reviewer starts` row (A11-241): red while the running board has no reviewer it should have (HEY-66), in the board's words; else green while herdr refuses no start, red naming each pull request, its head, how many starts in a row it refused, and herdr's reason, which is the fix. Null where there is no reviewer to
 * start: the provider is none or switched off. The board tries again on every sweep, so a refusal that is mended elsewhere (a herdr upgrade, a codex trust entry) clears by itself.
 *
 * @param settings the host's ticket settings, which say whether a reviewer runs
 * @param dependencies the doctor's dependencies, including the reviewer refusals herdr gave
 */
/**
 * How many times a refusal count reads: `once`, or a number of times.
 * @param count the number of refusals
 */
const times = (count: number): string => (count === 1 ? "once" : `${count} times`);

function reviewerStartsCheck(settings: TicketSettings, dependencies: DoctorDependencies): Check | null {
  const { provider, enabled } = settings.providers.blocks.reviewer;
  if (!enabled || provider === "none") return null;
  const missing = attempt(() => dependencies.reviewerMissing(settings.stateDir));
  if (!missing.ok) return failed("reviewer starts", `whether the board has its reviewer cannot be read: ${messageOf(missing.error)}`, "fix or delete the file it names: the board writes it again on its next sweep");
  if (missing.value !== null) return failed("reviewer starts", missing.value, "restart the board, after fixing anything the sentence names");
  const refused = dependencies.reviewerRefusals(settings.stateDir);
  if (refused.length === 0) return ok("reviewer starts", "herdr has refused no reviewer start");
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
function providerRow({ settings, block, wrapped, catalog }: Readonly<ProviderRowInput>): Check {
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
function concernSections(concern: ConcernEntry, summary: ConcernSummary, extra: readonly Check[] = []): Check[] {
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
 * @param dependencies the doctor's dependencies, including the plugin catalog and the repairs
 * @param place where the repository is, from the host's place reading
 */
export async function pluginHealthOf(settings: TicketSettings | null, dependencies: DoctorDependencies, place: HostPlaceReading): Promise<PluginHealth> {
  const { catalog, load, messaging, messagingChecks } = dependencies.agentOrgPlugins;
  const pluginDependencies: PluginDependencies = { env: dependencies.env, stateDir: settings?.stateDir ?? "", log: () => undefined, fetch: dependencies.fetch, exec: dependencies.exec, execAsync: dependencies.execAsync ?? ((file, arguments_, options) => Promise.resolve(dependencies.exec(file, arguments_, options))), readFile: dependencies.readFile, mode: dependencies.mode, probe: dependencies.probe, messaging: messagingHelpers(),
    pick: settings?.pick ?? "assigned", dependencyEpic: settings?.dependencyEpic, clones: settings?.clones ?? {}, policy: corePolicy(undefined, settings === null ? [] : reviewClaimIdentities(settings)), publishing: publishingHelpers(), reviewing: dependencies.reviewing, rows: coreRowsHelpers, place: () => Promise.resolve(place),
    ...(dependencies.repairs !== undefined && { repairs: pluginRepairsOf(dependencies.repairs) }), ...declarationFor(settings, place, dependencies) };
  return readPluginHealth({ catalog: catalog(), providers: settings?.providers ?? providersOfText(hostText(dependencies)), blocks: settings === null ? ["codeHost"] : PROVIDER_BLOCKS, deps: pluginDependencies, load,
    version: versionOf(dependencies), messaging: { state: messaging, checks: messagingChecks } });
}

/** The release the plugins' account says: what the doctor's `toolVersion` answers, else this install's own. */
const versionOf = ({ toolVersion = toolVersionOf }: DoctorDependencies): string => toolVersion();

/**
 * The declaration a plugin's rows read (HEY-8), from `declaredProject`, for `settings` of a host file that was accepted and whose `place` says it declares a project: any other host has none to check, and one
 * that cannot be read has its own row.
 */
function declarationFor(settings: TicketSettings | null, place: HostPlaceReading, { declaredProject }: DoctorDependencies): Pick<PluginDependencies, "declaredProject"> {
  if (declaredProject === undefined || settings === null || place.kind === "no-project") return {};
  return { declaredProject: async () => { try { return await declaredProject(); } catch { return null; } } };
}
