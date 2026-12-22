/**
 * Split out of `src/ticket-mode/settings.ts` so every part stays within 500 lines (max-lines burndown, module 55 declarations).,Moved: CONNECTOR_SHAPE, DEFAULT_AUTO_ANSWER, DEFAULT_AUTO_ANSWER_THRESHOLD, DEFAULT_READINESS, DENY_RULE_SHAPE, HIGHEST_PORT, INSTANCE_NAME_LIMIT, PICK_SHAPE, PLANNER_SHAPE, PREFLIGHT_SHAPE, PR_REVIEW_SHAPE, REVIEW_COMMENT_SHAPE, SERVE_PORTS_SHAPE, TEAM_KEY, WRITER_SHAPE, absolutePath, autoAnswerOf, captureOf, clonesOf, connectorPatterns, defaultInstance, denyRules, designToolsOf, draftsOf, fixRedMainOf, instanceOf, isTimeLimit, listenPortOf, localReviewOf, pickOf, planPattern, plannerOf, plansInBatches, pluginList, portsOf, prReviewOf, preflightOf, publishWhenOf, publisherOf, publisherSettingsOf, readinessOf, refuseRelativeSecretPaths, refuseUnservablePorts, repositoryNameOf, reviewCommentsOf, reviewerRequiredOf, servePort, sessionOf, settingOf, stateName, ticketKeyOf, ticketsOf, uiPortOf, word, writerOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { DEFAULT_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS, type Preflight } from "./preflight.ts";
import {
  isActive, PROVIDER_BLOCKS, PUBLISHER_SHAPE, resolveProviders, type BlockReport, type Providers,
  type Setting,
} from "./providers.ts";
import type { Catalog } from "../plugins/manifest.ts";
import type { ReviewCommentMatcher } from "../plugins/contracts/review-comments.ts";
import { pluginNamed } from "../plugins/registry.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";
import { DEFAULT_PUBLISH_WHEN, PUBLISH_WHEN, type PublishWhen } from "./board-view/publish-when.ts";
import { hostname } from "node:os";
import { isAbsolute } from "node:path";
import { isObject, positiveInteger, refuseUnlessRegularExpression } from "./settings-m1.ts";
import type {
  AutoAnswerSettings, DenyRule, PickScope, Planner, Publisher, Writer,
} from "./settings-m1.ts";

const DENY_RULE_SHAPE = "{ \"pattern\": \"<regular expression>\", \"reason\": \"<why>\" }";

const PLANNER_SHAPE = "must be { \"run\": \"<the planning worker's instruction, naming {key} or {keys}, and {dir}>\", \"state\": \"<optional: the state a planned ticket moves to>\" }";

/** Whether the planner plans the tickets queued together in one run: its instruction names `{keys}`. One that names only `{key}` plans each alone. */
export const plansInBatches = (planner: Planner | null): boolean => planner?.run.includes("{keys}") === true;

const CONNECTOR_SHAPE = "a regular expression anchored at the tool's name, such as \"^mcp__server__(get|list|search)_\"";

const WRITER_SHAPE = "must be { \"run\": \"<the ticket writer's instruction, naming {request} and {dir}>\", \"model\": \"<optional, opus>\", \"effort\": \"<optional, high>\" }";

const PREFLIGHT_SHAPE = `must be a list of { "name": "<shown on the board>", "run": "<a shell command that exits 0 when work may start>", "timeoutSeconds": "<optional, 1 to ${MAX_TIMEOUT_SECONDS}, ${DEFAULT_TIMEOUT_SECONDS} by default>" }`;

const REVIEW_COMMENT_SHAPE = "{ \"author\": \"<login>\", \"startsWith\": \"<text>\" }";

/**
 * Whether the answerer is on when `tickets.autoAnswer` is absent (A11-438). It turns on only by evidence: true only when the stored replay of past answered questions (`evals/auto-answer/result.json`) meets the bar
 * (`auto-answer-replay.ts`), and a test holds the two together.
 */
export const DEFAULT_AUTO_ANSWER = false;

/** The confidence an automatic answer needs when `tickets.autoAnswerThreshold` is absent (A11-438). */
export const DEFAULT_AUTO_ANSWER_THRESHOLD = 0.9;

/**
 * Whether the readiness score is on when `tickets.readiness` is absent (A11-443). It turns on only by evidence: true only when the stored check of past tickets against their runs
 * (`evals/readiness/result.json`) shows a clear link (`readiness-check.ts`), and a test holds the two together.
 */
export const DEFAULT_READINESS = false;

const PR_REVIEW_SHAPE = "must be a skill's name, `name` or `plugin:name`, such as \"a11ign:clean-code-review\"";

const PICK_SHAPE = "must be \"assigned\", { \"team\": \"<team key, such as A11>\" } or { \"project\": \"<project name>\" }";

/** A team's key as Linear spells one: a letter, then letters and digits. */
const TEAM_KEY = /^[A-Za-z][A-Za-z0-9]*$/;

const HIGHEST_PORT = 65_535;

const SERVE_PORTS_SHAPE = "must be { \"ui\": <port>, \"terminal\": <port> }, each optional, each a port from 1 to 65535";

/** `tickets.uiPort`, read from a `tickets` block as the settings read it: the loopback port the page listens on, 4748 by default. */
export function uiPortOf(tickets: Record<string, unknown>): number {
  const uiPort = settingOf(resolveProviders({ tickets }).blocks.exposure, "uiPort");
  return positiveInteger(uiPort.value, uiPort.at, 4748);
}

/** The longest `tickets.instance` name: a reviewer's claim description names it, and GitHub's status descriptions are 140 characters. */
const INSTANCE_NAME_LIMIT = 40;

/** The `clones` of `host` as absolute paths by repository name, refusing the host when it maps none or is no object. */
export function clonesOf(host: Record<string, unknown>): Record<string, string> {
  const clones = host.clones;
  if (!isObject(clones) || Object.keys(clones).length === 0) {
    throw new TicketSettingsRefusal("clones", "must map at least one repository name to its checkout, e.g. { \"nbl-ui-netbox\": \"/abs/nbl-ui-netbox\" }");
  }
  return Object.fromEntries(Object.entries(clones).map(([name, path]) => [name, absolutePath(path, `clones.${name}`)]));
}

/** The `tickets` of `host`, refusing the host when it is present and no object. */
export function ticketsOf(host: Record<string, unknown>): Record<string, unknown> {
  const tickets = host.tickets ?? {};
  if (!isObject(tickets)) throw new TicketSettingsRefusal("tickets", "must be an object when present");
  return tickets;
}

/** The `herdrSession` of `tickets` as a herdr session name, refusing the host when it is none. */
export function sessionOf(tickets: Record<string, unknown>): string {
  const session = tickets.herdrSession ?? "tickets";
  if (typeof session !== "string" || !/^[A-Za-z0-9_-]+$/.test(session)) throw new TicketSettingsRefusal("tickets.herdrSession", "must be a herdr session name");
  return session;
}

/**
 * A part of a plugin's setting that names a file of secret content (`secret: "path"` on a dotted entry, such as the tracker's `key.path`) must be an absolute path: refused by the name it was
 * read under, as the tracker key's path was before the key moved into its plugin (A11-159). The rest of a key's shape is the plugin's to judge, when it is created at start.
 */
export function refuseRelativeSecretPaths(providers: Providers, catalog: Catalog): void {
  for (const block of PROVIDER_BLOCKS) {
    const report = providers.blocks[block];
    Object.entries(pluginNamed(catalog, report.provider)?.settings ?? {}).forEach(([name, entry]) => {
      if (!name.includes(".") || entry.secret !== "path") return;
      const parent = report.settings[name.slice(0, name.lastIndexOf("."))];
      const part = name.slice(name.lastIndexOf(".") + 1);
      const value = parent !== undefined && isObject(parent.value) ? parent.value[part] : undefined;
      if (value !== undefined) absolutePath(value, `${parent.at}.${part}`);
    });
  }
}

export function absolutePath(value: unknown, field: string): string {
  if (typeof value !== "string" || !isAbsolute(value)) throw new TicketSettingsRefusal(field, `must be an absolute path, not ${JSON.stringify(value)}`);
  return value;
}

export function pluginList(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((name) => typeof name === "string" && /^[\w.-]+@[\w.-]+$/.test(name))) {
    throw new TicketSettingsRefusal("tickets.plugins", "must be a list of installed plugins as \"name@marketplace\", such as [\"nbl-ui@applied-ai\"]");
  }
  return Object.freeze([...value]);
}

export function planPattern(value: unknown): string | null {
  if (value === undefined) return null;
  const shape = "must be a regular expression that the name of a ticket's uploaded plan matches, such as \"-plan-[^/]*\\\\.md$\"";
  if (typeof value !== "string" || value === "") throw new TicketSettingsRefusal("tickets.plan", shape);
  refuseUnlessRegularExpression(value, "tickets.plan");
  return value;
}

/** `value` of `tickets.dependencyEpic`: a ticket's key as the tracker spells it, one word; null when absent. Whether the tracker has that ticket is the board's to read. */
export function ticketKeyOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^\S+$/.test(value)) throw new TicketSettingsRefusal("tickets.dependencyEpic", `must be a ticket's key, such as "ENG-12", not ${JSON.stringify(value)}`);
  return value;
}

/** `value` of `tickets.toolRepository`: `owner/name`; null when absent. */
export function repositoryNameOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(value)) throw new TicketSettingsRefusal("tickets.toolRepository", `must be a repository as "owner/name", not ${JSON.stringify(value)}`);
  return value;
}

/**
 * A planner needs the plan pattern, which is how the board knows which tickets already have a plan. This is the `planner` extension point's host key: whether
 * the skill it names is one a plugin provides is checked by `contractRows` (A11-139), not here, so this reader asks only the shape. Its state is the
 * tracker's `plannedState`, read from its own key (A11-144).
 */
export function plannerOf(value: unknown, plan: string | null, state: Setting): Planner | null {
  if (value === undefined) return null;
  const isKeysRun = (candidate: unknown): candidate is Record<string, unknown> & { run: string } => isObject(candidate) && typeof candidate.run === "string"
    && /\{keys?\}/.test(candidate.run) && candidate.run.includes("{dir}");
  if (!isKeysRun(value)) {
    throw new TicketSettingsRefusal("tickets.planner", PLANNER_SHAPE);
  }
  const planned = stateName(state.value, state.at);
  if (plan === null) throw new TicketSettingsRefusal("tickets.planner", "needs tickets.plan, which says which tickets have a plan already");
  return Object.freeze({ run: value.run, state: planned });
}

/** A state's name, without the spaces around it, which a state's name in the tracker never has; null when the host file names none. */
export function stateName(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.trim() === "") throw new TicketSettingsRefusal(field, "must be a state's name, such as \"In Progress\"");
  return value.trim();
}

/** `tickets.preflight`: a list of named shell commands, each of which must exit 0 before a run starts. Absent is none. Anything else is refused by name and place. */
export function preflightOf(value: unknown): readonly Preflight[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) throw new TicketSettingsRefusal("tickets.preflight", `${PREFLIGHT_SHAPE}, not ${JSON.stringify(value)}`);
  const names = new Set<string>();
  return Object.freeze(value.map((entry, index) => {
    const at = `tickets.preflight[${index}]`;
    if (!isObject(entry)) throw new TicketSettingsRefusal(at, `${PREFLIGHT_SHAPE}, not ${JSON.stringify(entry)}`);
    const { name, run, timeoutSeconds } = entry;
    if (typeof name !== "string" || name.trim() === "") throw new TicketSettingsRefusal(`${at}.name`, "must be a non-empty string, the name the board shows");
    if (names.has(name)) throw new TicketSettingsRefusal(`${at}.name`, `\`${name}\` is named twice`);
    names.add(name);
    if (typeof run !== "string" || run.trim() === "") throw new TicketSettingsRefusal(`${at}.run`, "must be a non-empty shell command");
    if (timeoutSeconds !== undefined && !isTimeLimit(timeoutSeconds)) {
      throw new TicketSettingsRefusal(`${at}.timeoutSeconds`, `must be a whole number from 1 to ${MAX_TIMEOUT_SECONDS}, not ${JSON.stringify(timeoutSeconds)}`);
    }
    return Object.freeze({ name, run, timeoutSeconds: (timeoutSeconds as number | undefined) ?? DEFAULT_TIMEOUT_SECONDS });
  }));
}

/** Whether `value` is a whole number of seconds a preflight command may be given. */
const isTimeLimit = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_TIMEOUT_SECONDS;

/**
 * `tickets.writer`: the ticket writer's instruction names both `{request}` and `{dir}`; its model and effort are one word each. Absent is null. This is the
 * `writer` extension point's host key: the skill it names is checked against a plugin's contract by `contractRows` and the doctor (A11-139), not here.
 */
export function writerOf(value: unknown): Writer | null {
  if (value === undefined) return null;
  const isRequestRun = (candidate: unknown): candidate is Record<string, unknown> & { run: string } => isObject(candidate) && typeof candidate.run === "string"
    && candidate.run.includes("{request}") && candidate.run.includes("{dir}");
  if (!isRequestRun(value)) {
    throw new TicketSettingsRefusal("tickets.writer", WRITER_SHAPE);
  }
  return Object.freeze({ run: value.run, model: word(value.model, "tickets.writer.model", "opus"), effort: word(value.effort, "tickets.writer.effort", "high") });
}

/**
 * The publisher of a block: its run, which names {prs} and {dir}, with its model, effort and connectors. A `none` block publishes nothing (null); a `slack`
 * block's run is refused by name at the key it was read from (A11-144).
 */
export function publisherOf(publish: BlockReport): Publisher | null {
  if (publish.provider === "none") return null;
  const publisher = publisherSettingsOf(publish);
  // A disabled publisher still has its settings validated, and kept in the file, so `enable` restores them; it publishes nothing, so the board has none.
  return isActive(publish) ? publisher : null;
}

/** The settings of a publisher that names a plugin, refused by name when its run is not one. */
function publisherSettingsOf(publish: BlockReport): Publisher {
  const run = settingOf(publish, "run");
  if (typeof run.value !== "string" || !run.value.includes("{prs}") || !run.value.includes("{dir}")) {
    throw new TicketSettingsRefusal(run.at, PUBLISHER_SHAPE);
  }
  const model = settingOf(publish, "model");
  const effort = settingOf(publish, "effort");
  const connectors = settingOf(publish, "connectors");
  return Object.freeze({ run: run.value, model: word(model.value, model.at, "haiku"), effort: word(effort.value, effort.at, "low"),
    connectors: connectorPatterns(connectors.value, connectors.at) });
}

/** A model's or an effort's name: one word. */
function word(value: unknown, field: string, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[\w.-]+$/.test(value)) throw new TicketSettingsRefusal(field, `must be one word, such as "${fallback}", not ${JSON.stringify(value)}`);
  return value;
}

/**
 * Each pattern must start `^mcp__`, so it is read from the start of a connector tool's name. An unanchored one, such as `Linear`, would also let
 * through any other connector whose tool name happens to contain it.
 */
export function connectorPatterns(value: unknown, list = "tickets.connectors"): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusal(list, `must be a list, each ${CONNECTOR_SHAPE}`);
  return Object.freeze(value.map((pattern: unknown, index) => {
    const field = `${list}[${index}]`;
    if (typeof pattern !== "string" || !pattern.startsWith("^mcp__")) throw new TicketSettingsRefusal(field, `must be ${CONNECTOR_SHAPE}, not ${JSON.stringify(pattern)}`);
    refuseUnlessRegularExpression(pattern, field);
    return pattern;
  }));
}

/** Whether this machine's pull requests wait for the reviewer: the block's `required` (already checked to be true or false), else whether the block names a reviewer plugin at all. */
export function reviewerRequiredOf(reviewer: BlockReport): boolean {
  const { value } = settingOf(reviewer, "required");
  return typeof value === "boolean" ? value : reviewer.provider !== "none";
}

/** When this machine's runs can be published: the block's `when` (already checked to be one of {@link PUBLISH_WHEN}), else Ready to merge. */
export function publishWhenOf(publish: BlockReport): PublishWhen {
  const { value } = settingOf(publish, "when");
  return PUBLISH_WHEN.find((when) => when === value) ?? DEFAULT_PUBLISH_WHEN;
}

/** `tickets.reviewComments`: a list of {@link REVIEW_COMMENT_SHAPE}, each with a login and a text that is not blank. Absent is none. Anything else is refused by name and place. */
export function reviewCommentsOf(value: unknown): readonly ReviewCommentMatcher[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusal("tickets.reviewComments", `must be a list of ${REVIEW_COMMENT_SHAPE}, not ${JSON.stringify(value)}`);
  return Object.freeze(value.map((matcher: unknown, index) => {
    const field = `tickets.reviewComments[${index}]`;
    if (!isObject(matcher)) throw new TicketSettingsRefusal(field, `must be ${REVIEW_COMMENT_SHAPE}`);
    if (typeof matcher.author !== "string" || matcher.author.trim() === "") throw new TicketSettingsRefusal(`${field}.author`, "must be the login of the account that posts the review comment");
    if (typeof matcher.startsWith !== "string" || matcher.startsWith.trim() === "") throw new TicketSettingsRefusal(`${field}.startsWith`, "must be the text the review comment's body starts with, not blank");
    return Object.freeze({ author: matcher.author.trim(), startsWith: matcher.startsWith.trim() });
  }));
}

export function denyRules(value: unknown): readonly DenyRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TicketSettingsRefusal("tickets.deny", `must be a list of ${DENY_RULE_SHAPE}`);
  return Object.freeze(value.map((rule: unknown, index) => {
    const field = `tickets.deny[${index}]`;
    const isDenyRule = (candidate: unknown): candidate is { pattern: string; reason: string } => isObject(candidate) && typeof candidate.pattern === "string"
      && candidate.pattern !== "" && typeof candidate.reason === "string" && candidate.reason !== "";
    if (!isDenyRule(rule)) {
      throw new TicketSettingsRefusal(field, `must be ${DENY_RULE_SHAPE}`);
    }
    refuseUnlessRegularExpression(rule.pattern, `${field}.pattern`);
    return Object.freeze({ pattern: rule.pattern, reason: rule.reason });
  }));
}

/** `tickets.designTools`: true when workers have a design tool, so a design gate's check is done. Absent is false. Any other value is refused by name. */
export function designToolsOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.designTools", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.autoAnswer`, `tickets.autoAnswerThreshold` and `tickets.autoAnswerModel` (A11-438): off, 0.9 and `haiku` when absent. A switch that is not true or false, a threshold that is not a number above 0 and at most 1, and a
 * model that is not a word are each refused by name.
 */
export function autoAnswerOf(tickets: Readonly<Record<string, unknown>>): AutoAnswerSettings {
  const { autoAnswer: on = DEFAULT_AUTO_ANSWER, autoAnswerThreshold: threshold = DEFAULT_AUTO_ANSWER_THRESHOLD, autoAnswerModel: model = "haiku" } = tickets;
  if (typeof on !== "boolean") throw new TicketSettingsRefusal("tickets.autoAnswer", `must be true or false, not ${JSON.stringify(on)}`);
  const thresholdRefused = typeof threshold !== "number" || !(threshold > 0 && threshold <= 1);
  if (thresholdRefused) throw new TicketSettingsRefusal("tickets.autoAnswerThreshold", `must be a number above 0 and at most 1, not ${JSON.stringify(threshold)}`);
  if (typeof model !== "string" || !/^[\w.[\]-]+$/.test(model)) throw new TicketSettingsRefusal("tickets.autoAnswerModel", `must be a model name, such as "haiku", not ${JSON.stringify(model)}`);
  return { on, threshold, model };
}

/** `tickets.fixRedMain`: false for the board not to file fix tickets for checks red on main (A11-428). Absent is true. Any other value is refused by name. */
export function fixRedMainOf(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.fixRedMain", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.readiness`: true for the Tickets page to show each ticket's readiness score (A11-443). Absent is {@link DEFAULT_READINESS}. Any other value is refused by name. */
export function readinessOf(value: unknown): boolean {
  if (value === undefined) return DEFAULT_READINESS;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.readiness", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.localReview`: true for a worker to run the reviewer on its local diff before it opens a pull request (A11-440). Absent is false. Any other value is refused by name. */
export function localReviewOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.localReview", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.capture`: true when this machine can capture the board for a worker. Absent is false. Any other value is refused by name. */
export function captureOf(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.capture", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.drafts`: true, or false for a worker to open its pull request ready. Absent is true. Any other value is refused by name. */
export function draftsOf(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.drafts", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.prReview`: the pre-PR review skill's name, or absent for none. Any other value is refused by name. This is the `prReview` extension point's host
 * key: whether a plugin provides the name is checked by `contractRows` (A11-139), not here.
 */
export function prReviewOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[\w.-]+(:[\w.-]+)?$/.test(value)) throw new TicketSettingsRefusal("tickets.prReview", `${PR_REVIEW_SHAPE}, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.pick`: absent or `"assigned"` is the key's own tickets; one object naming exactly one team key or one project name lists every open
 * ticket of it. A team key is upper-cased, as Linear stores it; a project name has its outer spaces dropped. Anything else is refused by name.
 */
export function pickOf(value: unknown): PickScope {
  if (value === undefined || value === "assigned") return "assigned";
  const isTeamPick = (candidate: unknown): candidate is { team: string } => isObject(candidate) && Object.keys(candidate).length === 1
    && typeof candidate.team === "string" && TEAM_KEY.test(candidate.team);
  const isProjectPick = (candidate: unknown): candidate is { project: string } => isObject(candidate) && Object.keys(candidate).length === 1
    && typeof candidate.project === "string" && candidate.project.trim() !== "";
  if (isTeamPick(value)) return Object.freeze({ team: value.team.toUpperCase() });
  if (isProjectPick(value)) return Object.freeze({ project: value.project.trim() });
  throw new TicketSettingsRefusal("tickets.pick", `${PICK_SHAPE}, not ${JSON.stringify(value)}`);
}

/**
 * The ports an exposure that serves on a network names for the page and the terminal (`tailnetPorts`, or the old `tickets.servePorts`): a setting is checked when the file holds
 * one, so a value no exposure could serve on is refused by name, at the key it was read from, even while the exposure is switched off. Any other key, a port that is not a port, and
 * two equal ports are each refused. The plugin that serves reads the same setting for the ports, and checks it again at start (`plugins/tailscale`).
 */
export function refuseUnservablePorts({ value, at }: Setting): Record<string, never> {
  if (value === undefined) return {};
  if (!isObject(value) || Object.keys(value).some((key) => key !== "ui" && key !== "terminal")) throw new TicketSettingsRefusal(at, SERVE_PORTS_SHAPE);
  const ports = { ui: servePort(value.ui, `${at}.ui`, 9443), terminal: servePort(value.terminal, `${at}.terminal`, 9444) };
  if (ports.ui === ports.terminal) throw new TicketSettingsRefusal(at, `ui and terminal must be different ports, and both are ${ports.ui}`);
  return {};
}

/** A tailnet HTTPS port: a whole number from 1 to 65535. */
function servePort(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > HIGHEST_PORT) throw new TicketSettingsRefusal(field, `must be a port from 1 to ${HIGHEST_PORT}, not ${JSON.stringify(value)}`);
  return value as number;
}

/** `tickets.instance` as set, or the machine's default name. A name that is not letters, digits, dots, underscores or hyphens, or is too long, is refused. */
export function instanceOf(value: unknown, machine: string): string {
  if (value === undefined) return defaultInstance(machine);
  if (typeof value !== "string" || !new RegExp(`^[A-Za-z0-9._-]{1,${INSTANCE_NAME_LIMIT}}$`).test(value)) {
    throw new TicketSettingsRefusal("tickets.instance", `must be a name of letters, digits, dots, underscores or hyphens, at most ${INSTANCE_NAME_LIMIT} characters`);
  }
  return value;
}

/** The name a machine's instance goes by when `tickets.instance` names none: its host name, with each character a claim may not hold made a hyphen (A11-149). */
export function defaultInstance(machine: string = hostname()): string {
  return machine.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, INSTANCE_NAME_LIMIT) || "machine";
}

/**
 * The settings, from the host file's parsed JSON. PURE: the caller reads the file.
 * @param home the user's home directory, for the default state directory
 * @param machine the machine's host name, which `tickets.instance` defaults to
 */
/** The instance's loopback port and the page's, from the exposure block. REFUSES naming the field when either is not a port, or they are equal. */
export function portsOf(exposure: BlockReport): Readonly<{ port: number; uiPort: number }> {
  const port = settingOf(exposure, "port");
  const uiPort = settingOf(exposure, "uiPort");
  const portNumber = listenPortOf(port.value, port.at, 4747);
  const uiPortNumber = listenPortOf(uiPort.value, uiPort.at, 4748);
  if (uiPortNumber === portNumber) throw new TicketSettingsRefusal(uiPort.at, `must differ from ${port.at}, which is ${portNumber} too`);
  return { port: portNumber, uiPort: uiPortNumber };
}

/** A setting of a block by its name; one the block holds no key of has no value, at its own name. */
export const settingOf = (report: BlockReport, name: string): Setting => report.settings[name] ?? { value: undefined, at: name };

/** The port a daemon listens on, `value` or `fallback`. REFUSES, naming `field`, one past the last port there is: `listen` would throw on it at every start. */
function listenPortOf(value: unknown, field: string, fallback: number): number {
  const port = positiveInteger(value, field, fallback);
  if (port > HIGHEST_PORT) throw new TicketSettingsRefusal(field, `must be a port from 1 to ${HIGHEST_PORT}, not ${port}`);
  return port;
}
