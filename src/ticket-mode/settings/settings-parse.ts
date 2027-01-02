/** Builds the ticket settings from a host file's parsed JSON, one group of fields at a time, in the order the file's keys are read and refused. This module imports neither host-config.ts nor project-config.ts: both resolve a project declaration at import, and ticket mode runs on a machine that declares none. */
import { homedir, hostname } from "node:os";
import { join } from "node:path";

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import { defaultCatalog, isTrackerConnector, pluginNamed } from "../../plugins/registry.ts";
import { eventSourcesOf } from "../change-hints/event-sources.ts";
import type { SchemaEntry } from "../config-schema/config-schema.types.ts";
import { neverHoldOf } from "../never-hold/setting.ts";
import { pricesOf } from "../outcomes/prices-config.ts";
import { isActive, PROVIDER_BLOCKS, resolveProviders } from "../providers/providers.ts";
import type { Providers } from "../providers/providers.types.ts";
import type { BlockReport } from "../providers/setting-reads.types.ts";
import { defaultTakenStates } from "../ticket-picking/pick-taken.ts";
import { triageOf } from "../triage/board/setting.ts";
import { defaultBinDirectory } from "../worker-files/worker-files.ts";
import { competitiveOf } from "./competitive-settings.ts";
import { autoAnswerOf, hasDesignTools, improvementsOf, isCaptureOn, isDraftsOn, isEvalLiveOn, isFixRedMainOn, isLessonsOn, isLocalReviewOn, isReadinessOn, pickOf, prReviewOf } from "./feature-readers.ts";
import type { TicketSettings } from "./index.types.ts";
import { instanceOf } from "./instance-identity.ts";
import { plannerOf, planPattern, writerOf } from "./planning-readers.ts";
import { portsOf, refuseUnservablePorts } from "./ports.ts";
import { isReviewerRequired, publisherOf, publishWhenOf } from "./publisher-readers.ts";
import { fleetCommandOf, workerLimitsOf } from "./run-limits.ts";
import { denyRules, pluginList, preflightOf, reviewCommentsOf, terminalTemplate } from "./run-rule-readers.ts";
import type { Head, ParseGiven, Parts } from "./settings-parse.types.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { hasTicketOnlyShape } from "./ticket-only-shape.ts";
import { connectorPatterns, repositoryNameOf, takenStatesOf, ticketKeyOf } from "./tracker-readers.ts";
import { absolutePath, isObject, positiveInteger, settingOf, stateName } from "./value-readers.ts";

/**
 * The settings, from the host file's parsed JSON. A wrong price table refuses the start, naming its field. The table is not kept: `/api/outcomes` reads the host file again on each request, so a change is in force at the next read. The tracker plugins' patterns in `tickets.connectors` belong to the tracker's block, whichever key holds them, so only the rest is read here.
 * @param host the host file's parsed JSON
 * @param given the home directory, the machine's host name and the plugin catalog the settings are read with, each one a default when it is not given
 * @param given.home the user's home directory, for the default state and bin directories
 * @param given.machine the machine's host name, which `tickets.instance` defaults to
 * @param given.catalog the plugin catalog the providers are resolved against
 */
export function parseTicketSettings(host: unknown, given: ParseGiven = {}): TicketSettings {
  const { home = homedir(), machine = hostname(), catalog = defaultCatalog() } = given;
  if (!isObject(host)) throw new TicketSettingsRefusalError("(root)", "must be a JSON object");
  const head = headOf(host, home, machine);
  const parts = partsOf(head, catalog);
  return Object.freeze({
    ...locationsOf(head, parts),
    ...planningOf(head, parts),
    ...switchesOf(head, parts),
    ...limitsOf(head, parts),
  });
}

function headOf(host: Record<string, unknown>, home: string, machine: string): Head {
  const repos = clonesOf(host);
  const tickets = ticketsOf(host);
  refuseMessagingOfAHostWithAProject(host, tickets);
  const stateDirectory = host.stateDir === undefined ? defaultStateDirectory(home) : absolutePath(host.stateDir, "stateDir");
  const session = sessionOf(tickets);
  const instance = instanceOf(tickets.instance, machine);
  const plan = planPattern(tickets.plan);
  return { host, home, repos, tickets, stateDir: stateDirectory, session, instance, plan };
}

function partsOf(head: Head, catalog: Catalog): Parts {
  const providers = resolveProviders(head.host, catalog);
  refuseRelativeSecretPaths(providers, catalog);
  const ports = portsOf(providers.blocks.exposure);
  pricesOf(head.tickets.prices);
  const isStackRequired = isCodeHostStackRequired(providers.blocks.codeHost);
  const otherConnectors = connectorPatterns(head.tickets.connectors).filter((pattern) => !isTrackerConnector(catalog, pattern));
  return { providers, ports, stackRequired: isStackRequired, otherConnectors };
}

function isCodeHostStackRequired(codeHost: BlockReport): boolean {
  const stack = settingOf(codeHost, "stack");
  if (stack.value !== undefined && typeof stack.value !== "boolean") throw new TicketSettingsRefusalError(stack.at, `must be true or false, not ${JSON.stringify(stack.value)}`);
  return stack.value ?? true;
}

function locationsOf(head: Head, parts: Parts) {
  return {
    ...machineOf(head, parts),
    ...pathsOf(head),
  };
}

function machineOf({ repos, tickets, session, instance }: Head, { ports }: Parts) {
  return {
    clones: repos,
    max: positiveInteger(tickets.max, "tickets.max", 3),
    port: ports.port,
    uiPort: ports.uiPort,
    herdrSession: session,
    instance,
  };
}

function pathsOf({ host, home, tickets, stateDir }: Head) {
  return {
    binDir: host.binDir === undefined ? defaultBinDirectory(home) : absolutePath(host.binDir, "binDir"),
    worktreeRoot: tickets.worktreeRoot === undefined ? join(stateDir, "tickets", "worktrees") : absolutePath(tickets.worktreeRoot, "tickets.worktreeRoot"),
    stateDir,
    brief: tickets.brief === undefined ? null : absolutePath(tickets.brief, "tickets.brief"),
    review: tickets.review === undefined ? null : absolutePath(tickets.review, "tickets.review"),
  };
}

function planningOf(head: Head, parts: Parts) {
  return {
    ...rulesAndPlansOf(head, parts),
    ...plannerAndWriterOf(head, parts),
    ...trackerStatesOf(head, parts),
    ...connectorsAndHoldsOf(head, parts),
  };
}

function rulesAndPlansOf({ tickets, plan }: Head, { providers }: Parts) {
  const terminal = settingOf(providers.blocks.exposure, "terminal");
  return {
    deny: denyRules(tickets.deny),
    reviewComments: reviewCommentsOf(tickets.reviewComments),
    plugins: pluginList(tickets.plugins),
    terminal: terminalTemplate(terminal.value, terminal.at),
    plan,
  };
}

function plannerAndWriterOf({ tickets, plan }: Head, { providers }: Parts) {
  const tracker = providers.blocks.tracker;
  return {
    planner: plannerOf(tickets.planner, plan, settingOf(tracker, "plannedState")),
    writer: writerOf(tickets.writer),
    preflight: preflightOf(tickets.preflight),
  };
}

function trackerStatesOf({ tickets }: Head, { providers }: Parts) {
  const tracker = providers.blocks.tracker;
  const plannedSetting = settingOf(tracker, "plannedState");
  const takenSetting = settingOf(tracker, "takenStates");
  const workingState = settingOf(tracker, "workingState");
  return {
    workingState: stateName(workingState.value, workingState.at),
    dependencyEpic: ticketKeyOf(tickets.dependencyEpic) ?? undefined,
    toolRepository: repositoryNameOf(tickets.toolRepository) ?? undefined,
    takenStates: takenStatesOf(takenSetting.value, takenSetting.at, defaultTakenStates(workingState.value, plannedSetting.value)),
  };
}

function connectorsAndHoldsOf({ tickets, repos }: Head, { providers, otherConnectors }: Parts) {
  const trackerConnectors = settingOf(providers.blocks.tracker, "connectors");
  return {
    connectors: Object.freeze([...connectorPatterns(trackerConnectors.value, trackerConnectors.at), ...otherConnectors]),
    neverHold: neverHoldOf(tickets.neverHold, Object.keys(repos)),
    eventSources: eventSourcesOf(tickets.eventSources, Object.keys(repos)),
  };
}

function switchesOf(head: Head, parts: Parts) {
  return {
    ...publishAndDraftsOf(head, parts),
    ...featureSwitchesOf(head),
    ...reviewAndPickOf(head, parts),
  };
}

function publishAndDraftsOf({ tickets }: Head, { providers }: Parts) {
  const { publish } = providers.blocks;
  return {
    publish: publisherOf(publish),
    drafts: isDraftsOn(tickets.drafts),
  };
}

function featureSwitchesOf({ tickets }: Head) {
  return {
    designTools: hasDesignTools(tickets.designTools),
    fixRedMain: isFixRedMainOn(tickets.fixRedMain),
    lessons: isLessonsOn(tickets.lessons),
    localReview: isLocalReviewOn(tickets.localReview),
    readiness: isReadinessOn(tickets.readiness),
    autoAnswer: autoAnswerOf(tickets),
    capture: isCaptureOn(tickets.capture),
    evalLive: isEvalLiveOn(tickets.evalLive),
  };
}

function reviewAndPickOf({ tickets }: Head, { providers }: Parts) {
  const { publish, reviewer } = providers.blocks;
  return {
    prReview: prReviewOf(tickets.prReview),
    reviewer: isActive(reviewer) ? reviewer.provider : null,
    reviewerRequired: isReviewerRequired(reviewer),
    publishWhen: publishWhenOf(publish),
    pick: pickOf(tickets.pick),
  };
}

function limitsOf({ tickets }: Head, { providers, stackRequired }: Parts) {
  const { exposure } = providers.blocks;
  return {
    ...workerLimitsOf(tickets),
    fleetCommand: fleetCommandOf(tickets.fleetCommand),
    competitive: competitiveOf(tickets.competitive), triage: triageOf(tickets.triage),
    improvements: improvementsOf(tickets.improvements),
    ...refuseUnservablePorts(settingOf(exposure, "tailnetPorts")),
    stackRequired,
    providers,
  };
}

/** The `clones` of `host` as absolute paths by repository name, refusing the host when it maps none or is no object. */
function clonesOf(host: Record<string, unknown>): Record<string, string> {
  const clones = host.clones;
  if (!isObject(clones) || Object.keys(clones).length === 0) {
    throw new TicketSettingsRefusalError("clones", "must map at least one repository name to its checkout, e.g. { \"nbl-ui-netbox\": \"/abs/nbl-ui-netbox\" }");
  }
  return Object.fromEntries(Object.entries(clones).map(([name, path]) => [name, absolutePath(path, `clones.${name}`)]));
}

/** The `tickets` of `host`, refusing the host when it is present and no object. */
function ticketsOf(host: Record<string, unknown>): Record<string, unknown> {
  const tickets = host.tickets ?? {};
  if (!isObject(tickets)) throw new TicketSettingsRefusalError("tickets", "must be an object when present");
  return tickets;
}

/** The `herdrSession` of `tickets` as a herdr session name, refusing the host when it is none. */
function sessionOf(tickets: Record<string, unknown>): string {
  const session = tickets.herdrSession ?? "tickets";
  if (typeof session !== "string" || !/^[A-Za-z0-9_-]+$/.test(session)) throw new TicketSettingsRefusalError("tickets.herdrSession", "must be a herdr session name");
  return session;
}

/**
 * `tickets.messaging` (in `tickets`, of the parsed host file `host`) is a ticket-only host's messaging (HEY-102). A host with a project holds messaging in its project's `messaging` key and reads no other
 * source, so the key is refused by name there: one that is ignored without a word is a setting the person believes is in force.
 */
function refuseMessagingOfAHostWithAProject(host: Record<string, unknown>, tickets: Record<string, unknown>): void {
  if (Object.hasOwn(tickets, "messaging") && !hasTicketOnlyShape(host)) {
    throw new TicketSettingsRefusalError("tickets.messaging", "is not read on a host that declares a project: messaging is set in its project.json's messaging key");
  }
}

/**
 * A part of a plugin's setting that names a file of secret content (`secret: "path"` on a dotted entry, such as the tracker's `key.path`) must be an absolute path: refused by the name it was
 * read under, as the tracker key's path was before the key moved into its plugin. The rest of a key's shape is the plugin's to judge, when it is created at start.
 * @param providers the resolved provider blocks
 * @param catalog the plugin catalog the providers are resolved against
 */
function refuseRelativeSecretPaths(providers: Providers, catalog: Catalog): void {
  for (const block of PROVIDER_BLOCKS) refuseRelativeSecretPathsOf(providers.blocks[block], catalog);
}

/**
 * Refuses each secret path of one provider block that is not absolute.
 * @param report the provider block, whose plugin's settings are checked
 * @param catalog the plugin catalog the provider is resolved against
 */
function refuseRelativeSecretPathsOf(report: BlockReport, catalog: Catalog): void {
  const settings = pluginNamed(catalog, report.provider)?.settings ?? {};
  for (const [name, entry] of Object.entries(settings)) refuseRelativeSecretPath(report, name, entry);
}

/**
 * Refuses a secret path that is not absolute, when the setting `name` of the block is one.
 * @param report the provider block the setting is in
 * @param name the setting's dotted name
 * @param entry the setting's schema entry
 */
function refuseRelativeSecretPath(report: BlockReport, name: string, entry: SchemaEntry): void {
  if (!name.includes(".") || entry.secret !== "path") return;
  const parent = report.settings[name.slice(0, name.lastIndexOf("."))];
  const part = name.slice(name.lastIndexOf(".") + 1);
  const value = parent !== undefined && isObject(parent.value) ? parent.value[part] : undefined;
  if (value !== undefined) absolutePath(value, `${parent.at}.${part}`);
}
