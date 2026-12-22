// @ts-check
// module: ticket mode's settings -- the host file's `clones` (the repositories a ticket can be queued to) and its optional `tickets` block
//
// MACHINE FACTS ONLY, IN THE HOST FILE AGENT-ORG ALREADY READS. Which repositories this machine has checked out, where worktrees go, how many
// workers it can carry and where the tracker's key lives are facts no repository can know, which is the host file's rule (`host-config.ts`'s
// header). Nothing here is a fact about one repository: a worker reads its own `CLAUDE.md`, and chooses the repository only when none is planned or
// defaulted from its ticket's project (A11-116). The optional `brief`,
// `deny`, `plugins` and `connectors` say how workers behave on this machine, for example how they share its dev servers with each other and with
// the person, and which of the person's connectors they may call.
// The optional `plan` says how the board recognises a ticket's plan among the files uploaded to it, and `pick` which tickets the Pick view lists.
// The concerns that name a provider (the tracker, the code host, the publisher, the reviewer and the exposure: where the board and a worker's terminal
// are served) are the named blocks under `tickets.providers`, read by `providers.ts`, which this module validates. Their old keys still stand for one
// release, as aliases, and `doctor --fix` moves them (A11-144).
//
// READ RAW, AS `haiku-brief.ts` READS ITS KEY. `readHostConfig` ignores unknown keys, so `tickets` is inert to every existing reader, and this
// module does not teach the strict reader a block only ticket mode uses. It imports neither `host-config.ts` nor `project-config.ts`: both
// resolve a project declaration at import, and ticket mode runs on a machine that declares none.
//
// IT REFUSES BY NAME. An absent host file, a `clones` that is not a map of absolute paths, and a mistyped `tickets` field are each refused naming
// the field, never answered with a guess.
import { defaultBinDir } from "./worker-files.ts";
import { pricesOf } from "./outcomes/prices-config.ts";
import { isActive, resolveProviders } from "./providers.ts";
import type { Catalog } from "../plugins/manifest.ts";
import { defaultCatalog, isTrackerConnector } from "../plugins/registry.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";
import { defaultTicketStateDir, HOST_FILE_ENV, hostFilePath } from "./jobserver/ticket-state-dir.ts";
import { defaultTakenStates } from "./pick-taken.ts";
import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import {
  fleetCommandOf, isObject, lessonsOf, positiveInteger, refuseMessagingOfAHostWithAProject,
  takenStatesOf, terminalTemplate, workerLimitsOf,
} from "./settings-m1.ts";
import type { TicketSettings } from "./settings-m1.ts";
import { absolutePath, autoAnswerOf, captureOf, clonesOf, connectorPatterns, denyRules, designToolsOf, draftsOf, fixRedMainOf, instanceOf, localReviewOf, pickOf, planPattern, plannerOf, pluginList, portsOf, prReviewOf, preflightOf, publishWhenOf, publisherOf, readinessOf, refuseRelativeSecretPaths, refuseUnservablePorts, repositoryNameOf, reviewCommentsOf, reviewerRequiredOf, sessionOf, settingOf, stateName, ticketKeyOf, ticketsOf, writerOf } from "./settings-m2.ts";
export { DEFAULT_AUTO_ANSWER, DEFAULT_AUTO_ANSWER_THRESHOLD, DEFAULT_READINESS, defaultInstance, plansInBatches, uiPortOf } from "./settings-m2.ts";
export { DEFAULT_EVAL_TOKEN_CAP, DEFAULT_FILING_AFTER_HOURS, DEFAULT_FILING_DAILY_CAP, DEFAULT_IDLE_FILL, DEFAULT_OPERATOR, DEFAULT_OVERLAP_RESERVE_MINUTES, DEFAULT_STALL_TIMEOUT_HOURS, ciLimitsOf, claimantOf, instanceIdOf, ticketsBlock } from "./settings-m1.ts";
export type { AutoAnswerSettings, DenyRule, FilingSettings, IdleFillSettings, OperatorSettings, PickScope, Planner, Publisher, StallTimeoutHours, TicketSettings, Writer } from "./settings-m1.ts";

export { TicketSettingsRefusal };

/** The host file's variable and path, which `jobserver/ticket-state-dir.ts` declares for the trace jobs too (HEY-249). */
export { HOST_FILE_ENV, hostFilePath };

/** The settings from the file `$ATOMAUT_HOST` names, or from `~/.atomaut/host.json` when it is unset or empty. REFUSES naming the file when it cannot be read. */
export function readTicketSettings(env: Record<string, string | undefined> = process.env, read: (path: string) => string = (path) => readFileSync(path, "utf8"), home: string = homedir()): TicketSettings {
  const path = hostFilePath(env, home);
  let text: string;
  try {
    text = read(path);
  } catch {
    throw new TicketSettingsRefusal(HOST_FILE_ENV, `names ${path}, which cannot be read`);
  }
  try {
    return parseTicketSettings(JSON.parse(text));
  } catch (err) {
    if (err instanceof TicketSettingsRefusal) throw err;
    throw new TicketSettingsRefusal(HOST_FILE_ENV, `names ${path}, which is not valid JSON`);
  }
}

export function parseTicketSettings(host: unknown, home: string = homedir(), machine: string = hostname(), catalog: Catalog = defaultCatalog()): TicketSettings {
  if (!isObject(host)) throw new TicketSettingsRefusal("(root)", "must be a JSON object");
  const repos = clonesOf(host);
  const tickets = ticketsOf(host);
  refuseMessagingOfAHostWithAProject(host, tickets);
  const stateDir = host.stateDir === undefined ? defaultTicketStateDir(home) : absolutePath(host.stateDir, "stateDir");
  const session = sessionOf(tickets);
  const instance = instanceOf(tickets.instance, machine);
  const plan = planPattern(tickets.plan);
  const providers = resolveProviders(host, catalog);
  refuseRelativeSecretPaths(providers, catalog);
  const { tracker, codeHost, publish, reviewer, exposure } = providers.blocks;
  const { port: portNumber, uiPort: uiPortNumber } = portsOf(exposure);
  // A wrong price table refuses the start, naming its field. The table is not kept: `/api/outcomes` reads the host file again on each request, so a change is in force at the next read (A11-430).
  pricesOf(tickets.prices);
  const stack = settingOf(codeHost, "stack");
  if (stack.value !== undefined && typeof stack.value !== "boolean") throw new TicketSettingsRefusal(stack.at, `must be true or false, not ${JSON.stringify(stack.value)}`);
  const trackerConnectors = settingOf(tracker, "connectors");
  const takenSetting = settingOf(tracker, "takenStates");
  const plannedSetting = settingOf(tracker, "plannedState");
  // The tracker plugins' patterns in `tickets.connectors` belong to the tracker's block, whichever key the file holds them under, so only the rest is read here.
  const otherConnectors = connectorPatterns(tickets.connectors).filter((pattern) => !isTrackerConnector(catalog, pattern));
  const terminal = settingOf(exposure, "terminal");
  const workingState = settingOf(tracker, "workingState");
  return Object.freeze({
    // NOT FROZEN: the board adds a clone it made on demand (`org-repos.ts`, A11-355) to this one record, so every reader of the settings sees it without the board restarting.
    clones: repos,
    max: positiveInteger(tickets.max, "tickets.max", 3),
    port: portNumber,
    uiPort: uiPortNumber,
    herdrSession: session,
    instance,
    binDir: host.binDir === undefined ? defaultBinDir(home) : absolutePath(host.binDir, "binDir"),
    worktreeRoot: tickets.worktreeRoot === undefined ? join(stateDir, "tickets", "worktrees") : absolutePath(tickets.worktreeRoot, "tickets.worktreeRoot"),
    stateDir,
    brief: tickets.brief === undefined ? null : absolutePath(tickets.brief, "tickets.brief"),
    review: tickets.review === undefined ? null : absolutePath(tickets.review, "tickets.review"),
    deny: denyRules(tickets.deny),
    reviewComments: reviewCommentsOf(tickets.reviewComments),
    plugins: pluginList(tickets.plugins),
    terminal: terminalTemplate(terminal.value, terminal.at),
    plan,
    planner: plannerOf(tickets.planner, plan, settingOf(tracker, "plannedState")),
    writer: writerOf(tickets.writer),
    preflight: preflightOf(tickets.preflight),
    workingState: stateName(workingState.value, workingState.at),
    dependencyEpic: ticketKeyOf(tickets.dependencyEpic),
    toolRepository: repositoryNameOf(tickets.toolRepository),
    takenStates: takenStatesOf(takenSetting.value, takenSetting.at, defaultTakenStates(workingState.value, plannedSetting.value)),
    connectors: Object.freeze([...connectorPatterns(trackerConnectors.value, trackerConnectors.at), ...otherConnectors]),
    publish: publisherOf(publish),
    drafts: draftsOf(tickets.drafts),
    designTools: designToolsOf(tickets.designTools),
    fixRedMain: fixRedMainOf(tickets.fixRedMain),
    lessons: lessonsOf(tickets.lessons),
    localReview: localReviewOf(tickets.localReview),
    readiness: readinessOf(tickets.readiness),
    autoAnswer: autoAnswerOf(tickets),
    capture: captureOf(tickets.capture),
    prReview: prReviewOf(tickets.prReview),
    reviewer: isActive(reviewer) ? reviewer.provider : null,
    reviewerRequired: reviewerRequiredOf(reviewer),
    publishWhen: publishWhenOf(publish),
    pick: pickOf(tickets.pick),
    ...workerLimitsOf(tickets),
    fleetCommand: fleetCommandOf(tickets.fleetCommand),
    // Where the tailnet ports were read before they moved to the exposure plugin: a value no exposure could serve on is still refused after the fields before it.
    ...refuseUnservablePorts(settingOf(exposure, "tailnetPorts")),
    stackRequired: stack.value ?? true,
    providers,
  });
}

