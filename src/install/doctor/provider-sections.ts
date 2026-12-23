// @ts-check
/**
 * ONE SECTION FOR EACH ATOMAUT PLUGIN (A11-163).
 */

import { type ProviderBlock, providersOfText, PROVIDER_BLOCKS } from "../../ticket-mode/providers.ts";
import type { TicketSettings } from "../../ticket-mode/settings.ts";
import { type Check, failed, ok } from "./check-row.ts";
import { type RepairSeams, agentOrgRepair, guardedRepair } from "../doctor-repair.ts";
import type { PluginRepairs, HostPlaceReading, Catalog, PluginDeps } from "../../plugins/manifest.ts";
import { type ConcernEntry, type PluginEntry, type PluginHealth, sectionPlugins, sectionHeader } from "../../plugins/health.ts";
import type { Concern } from "../../plugins/concerns.ts";
import type { DoctorDeps } from "./doctor-deps.ts";
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { enableReviewerCommand } from "../../ticket-mode/concern-states.ts";
import { sourceWords, messagingPlaceWords, PROJECT_MESSAGING } from "../../plugins/view.ts";
import { messagingHelpers } from "../../messaging/plugin-helpers.ts";
import { corePolicy, reviewClaimIdentities } from "../../plugins/policy.ts";
import { publishingHelpers } from "../../plugins/publishing-helpers.ts";
import { coreRowsHelpers } from "../../plugins/active.ts";
import { readPluginHealth, toolVersionOf } from "../../plugins/health-read.ts";
import { hostText } from "./host-file-rows.ts";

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

/** What the publisher row adds when this machine publishes before review (`tickets.providers.publish.when`), so a person reading doctor sees that the channel hears of pull requests no reviewer has passed. */
const publishWhenWords = (settings: TicketSettings): string => (settings.publishWhen === "awaiting-review" ? ", publishing a run once it awaits only its review (when: awaiting-review)" : "");

const pluginFailed = (plugin: string, why: string, fix: string): Check => failed(`plugin ${plugin}`, why, fix);

/** What a plugin's rows repair with (A11-500): core's repairs, over this machine's seams, so a plugin's repair runs as a core row's does. */
const pluginRepairsOf = (seams: RepairSeams): PluginRepairs => ({
  agentOrg: (args, runs) => agentOrgRepair(seams, args, runs),
  guarded: guardedRepair,
  moveAside: seams.moveAside,
  editHostFile: seams.editHostFile,
  editProjectFile: seams.editProjectFile,
});

/** The plugin a block names, if the concern has one in force: the one section its provider row summarises. */
const namedEntry = (concern: ConcernEntry): PluginEntry | undefined => concern.plugins.find((plugin) => plugin.enabled || plugin.installed);

/** Rows under a section's header. */
const under = (section: string, rows: readonly Check[]): Check[] => rows.map((row) => ({ ...row, section }));

const concernOf = (health: PluginHealth, concern: Concern): ConcernEntry => health.concerns.find((entry) => entry.concern === concern)!;

/** The machine checks a provider's row summarises beside its plugin's own rows. */
type Machine = Readonly<{ terminal: readonly Check[] }>;

/** The registry's refusals, in a section of their own: they name no concern, so no plugin's section holds them. */
const registrySection = (health: PluginHealth): Check[] => under("refused by the registry", health.refused.map(({ plugin, failure }) => pluginFailed(plugin, failure.why, failure.fix)));

/** Where the repository is, per `ask`: the host's `hostPlace` reading, or `no-project` when no project is declared, or the first line of the reading's failure. */
export async function placeReading(ask: { noProject: boolean; deps: DoctorDeps }): Promise<HostPlaceReading> {
  return ask.noProject ? { kind: "no-project" } : await ask.deps.hostPlace().catch((cause: unknown): HostPlaceReading => ({ kind: "unreadable", reason: String((cause as Error)?.message ?? cause).split("\n")[0] }));
}

/** The report's sections `ask`'s health and settings give: the health summary alone when there are no settings, else one section per atomaut plugin, in concern order (A11-163). */
export function sectionsOf(ask: { settings: TicketSettings | null; health: PluginHealth; terminal: readonly Check[]; deps: DoctorDeps }): Check[] {
  return ask.settings === null ? hostlessSections(ask.health) : pluginSections(ask.settings, ask.health, { terminal: ask.terminal }, ask.deps);
}

/** Every plugin section, in the order tracker, code host, publisher, reviewer, exposure, messaging, then what the registry refused. */
function pluginSections(settings: TicketSettings, health: PluginHealth, { terminal }: Machine, deps: DoctorDeps): Check[] {
  const summarise = (block: ProviderBlock, machine: readonly Check[] = []) => (_entry: PluginEntry | undefined, rows: readonly Check[]): Check[] => [providerRow(settings, block, [...machine, ...rows], deps.agentOrgPlugins.catalog())];
  return [
    ...concernSections(concernOf(health, "tracker"), summarise("tracker")),
    ...concernSections(concernOf(health, "codeHost"), summarise("codeHost")),
    ...concernSections(concernOf(health, "publisher"), summarise("publish")),
    ...concernSections(concernOf(health, "reviewer"), (entry, rows) => {
      const starts = reviewerStartsCheck(settings, deps);
      return [...(starts === null ? [] : [starts]), ...summarise("reviewer", starts === null ? [] : [starts])(entry, rows)];
    }),
    ...concernSections(concernOf(health, "exposure"), summarise("exposure", terminal)),
    ...messagingSections(health),
    ...registrySection(health),
  ];
}

/**
 * The `reviewer starts` row (A11-241): green while herdr refuses no start, red naming each pull request, its head, how many starts in a row it refused, and herdr's reason, which is the fix. Null where there is no reviewer to
 * start: the provider is none or switched off. The board tries again on every sweep, so a refusal that is mended elsewhere (a herdr upgrade, a codex trust entry) clears by itself.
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
 */
function providerRow(settings: TicketSettings, block: ProviderBlock, wrapped: readonly Check[], catalog: Catalog): Check {
  const { provider, enabled } = settings.providers.blocks[block];
  const name = `${PROVIDER_LABEL[block]} (${provider}${enabled || provider === "none" ? "" : ", disabled"})`;
  // Reviews required and no reviewer to do them (none, or switched off) is a failure that names the command that puts one back (A11-161); not required, the machine says nothing more of it.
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
 */
function concernSections(concern: ConcernEntry, summary: (named: PluginEntry | undefined, rows: readonly Check[]) => Check[], extra: readonly Check[] = []): Check[] {
  const named = namedEntry(concern);
  const sections = sectionPlugins(concern).flatMap((entry) => {
    const rows = pluginRowsOf(entry);
    return under(sectionHeader(concern.label, entry), entry === named ? [...rows, ...summary(entry, rows)] : rows);
  });
  // A concern no plugin runs still has its row (the provider is none, or names a plugin the registry does not hold), whether or not another plugin of it failed.
  return named === undefined ? [...sections, ...under(`${concern.label}: none`, [...extra, ...summary(undefined, extra)])] : sections;
}

/** A plugin's own rows: the checks it reported, then the row that says it failed, unless one of the checks already says it (a key that cannot be read says why `create` threw, with its own fix). */
function pluginRowsOf(entry: PluginEntry): Check[] {
  const { failure } = entry;
  const said = failure !== null && entry.checks.some((check) => !check.ok && check.detail === failure.why);
  return [...entry.checks, ...(failure === null || said ? [] : [pluginFailed(entry.name, failure.why, failure.fix)])];
}

/**
 * The messaging section (A11-158, A11-162): what the project's `messaging` key says, and for a plugin that is on, the checks it declares, which its row summarises. Messaging is configured in
 * `project.json`'s `messaging` key (not a provider block); a key the messaging reader refuses is the row's failure.
 */
function messagingSections(health: PluginHealth): Check[] {
  const { messaging, messagingFailure } = health;
  const named = namedEntry(concernOf(health, "messaging"));
  // A key that names a plugin the registry does not hold has no entry to fail: its refusal is the row.
  const unknown = named === undefined && messagingFailure !== null && messaging.provider !== null ? [pluginFailed(messaging.provider, messagingFailure.why, messagingFailure.fix)] : [];
  return concernSections(concernOf(health, "messaging"), (_entry, rows) => {
    if (messaging.provider === null) return [ok("messaging (none)", messaging.why)];
    const { provider } = messaging;
    if (!messaging.enabled) return [ok(`messaging (${provider}, disabled)`, "disabled: nothing is sent to the chairman and nothing is asked, and its settings are kept for `atomaut plugin enable`")];
    const failing = rows.filter((check) => !check.ok);
    const name = `messaging (${provider})`;
    const where = `configured in ${messagingPlaceWords(messaging.place ?? PROJECT_MESSAGING)}`;
    return [failing.length === 0 ? ok(name, rows.length === 0 ? where : `${where}, and its checks pass`)
      : failed(name, `${where}: ${failing.map((check) => check.detail).join("; ")}`, failing[0].fix ?? "fix the check it summarises")];
  }, unknown);
}

/**
 * The sections of a host file the reader refused: its row says why, and nothing of the plugins is built but the code host's, whose rows are shown as they always were, with no provider row
 * to summarise them. The registry's refusals are still said.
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
 */
export async function pluginHealthOf(settings: TicketSettings | null, deps: DoctorDeps, place: HostPlaceReading): Promise<PluginHealth> {
  const { catalog, load, messaging, messagingChecks } = deps.agentOrgPlugins;
  const pluginDeps: PluginDeps = { env: deps.env, stateDir: settings?.stateDir ?? "", log: () => undefined, fetch: deps.fetch, exec: deps.exec, execAsync: deps.execAsync ?? ((file, args, options) => Promise.resolve(deps.exec(file, args, options))), readFile: deps.readFile, mode: deps.mode, probe: deps.probe, messaging: messagingHelpers(),
    pick: settings?.pick ?? "assigned", dependencyEpic: settings?.dependencyEpic ?? null, clones: settings?.clones ?? {}, policy: corePolicy(undefined, settings === null ? [] : reviewClaimIdentities(settings)), publishing: publishingHelpers(), reviewing: deps.reviewing, rows: coreRowsHelpers, place: () => Promise.resolve(place),
    ...(deps.repairs === undefined ? {} : { repairs: pluginRepairsOf(deps.repairs) }), ...declarationFor(settings, place, deps) };
  return readPluginHealth({ catalog: catalog(), providers: settings?.providers ?? providersOfText(hostText(deps)), blocks: settings === null ? ["codeHost"] : PROVIDER_BLOCKS, deps: pluginDeps, load,
    version: toolVersionOf(), messaging: { state: messaging, checks: messagingChecks } });
}

/**
 * The declaration a plugin's rows read (HEY-8), from `declaredProject`, for `settings` of a host file that was accepted and whose `place` says it declares a project: any other host has none to check, and one
 * that cannot be read has its own row.
 */
function declarationFor(settings: TicketSettings | null, place: HostPlaceReading, { declaredProject }: DoctorDeps): Pick<PluginDeps, "declaredProject"> {
  if (settings === null || place.kind === "no-project" || declaredProject === undefined) return {};
  return { declaredProject: () => declaredProject().catch(() => null) };
}
