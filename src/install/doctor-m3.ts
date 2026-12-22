/**
 * Split out of `src/install/doctor.ts` so every part stays within 500 lines (max-lines burndown, module 48 declarations).,Moved: CONTRACT_FIX, MIN_NODE_MAJOR, MOVE_HERDR, Machine, PluginRowDeps, UPDATE_GRACE_HOURS, aliasChecks, boardFiguresWhenRunning, boardHealthChecks, chromiumChecks, drainChecks, failedStepCheck, flakyTestsCheck, herdrIntegrationChecks, herdrPlaceOf, herdrPluginRows, herdrRows, herdrScopeChecks, herdrScopeRow, herdrStaleCheck, herdrUpkeepChecks, herdrVersionCheck, hostPathOf, hostText, integrationCheck, longWaitChecks, namedEntry, nodeCheck, placeReading, pluginHealthOf, providerRow, publishWhenWords, registeredCheck, reliabilityChecks, report, serviceChecks, spanRowsOf, startRepair, stillOwed, terminalChecks, toolRepair, under, unreadableFlakesCheck, updateLagCheck, updateRepair, waitDayRowsOf, warned, watchdogCheck. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { messagingHelpers } from "../messaging/plugin-helpers.ts";
import { type TicketSettings } from "../ticket-mode/settings.ts";
import { PROVIDER_BLOCKS, type ProviderBlock, providersOfText } from "../ticket-mode/providers.ts";
import { type ConcernEntry, type PluginEntry, type PluginHealth } from "../plugins/health.ts";
import { readPluginHealth, toolVersionOf } from "../plugins/health-read.ts";
import type {
  Catalog, HostPlaceReading, PluginDeps, Repair, RepairRuns,
} from "../plugins/manifest.ts";
import { publishingHelpers } from "../plugins/publishing-helpers.ts";
import { enableReviewerCommand } from "../ticket-mode/concern-states.ts";
import { flakesPath } from "../ticket-mode/flakes.ts";
import { longWaitSentence } from "../ticket-mode/board-view/long-waits.ts";
import type { HealthFigures } from "../ticket-mode/health-figures.ts";
import { CALL_FAILURES_WARN_PER_100, healthFlags } from "../ticket-mode/health-flags.ts";
import { reliabilityRows } from "../ticket-mode/reliability/rows.ts";
import { sourceWords } from "../plugins/view.ts";
import { hostFilePath } from "./paths.ts";
import { compareReleaseTags, isReleaseTag } from "../lib/release-tag.ts";
import { type ServiceName, type ServiceState } from "./service.ts";
import { unknownToHerdr } from "./herdr-status.ts";
import {
  HERDR_INTEGRATIONS, HERDR_PLUGINS, herdrBehind, herdrVersionOf, integrationInstallCommand,
  integrationStates, isBehind, describeInstalled, isInstallCommand, missingBuild, pluginEntries,
  pluginInstallCommand, pluginUninstallCommand, type HerdrStatusFile, type InstalledPlugin,
} from "./herdr-upkeep.ts";
import { HOUR_MS } from "./update-safety.ts";
import { type HerdrPlace } from "./herdr-place.ts";
import { herdrCopiesChecks } from "./herdr-copies.ts";
import { agentOrgRepair, guardedRepair, programRepair, type RepairSeams } from "./doctor-repair.ts";
import { TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { DEFAULT_TERMINAL_PORT, loopbackPort } from "./terminal.ts";
import { BUILD_LABELS, buildStarts, PLAYWRIGHT_CLI } from "./chromium.ts";
import { coreRowsHelpers } from "../plugins/active.ts";
import { corePolicy, reviewClaimIdentities } from "../plugins/policy.ts";
import { spanRows } from "./doctor-spans.ts";
import { waitDayRows } from "./doctor-wait-days.ts";
import {
  WITHOUT_PLUGIN, declarationFor, integrationsRepair, pluginRepairsOf,
} from "./doctor-m1.ts";
import type { Check, DoctorDeps } from "./doctor-m1.ts";
import {
  HEALTH_FIXES, PROVIDER_LABEL, aliasRepair, failed, herdrRow, installRepair, longWaitFix, ok,
  pinnedHerdrStep, rowText, startRuns, terminalAddressRepair, textOrNull, unbuiltCheck,
  withRepair,
} from "./doctor-m2.ts";

export const MIN_NODE_MAJOR = 24;

/** The contract mismatch's fix, as `preflight`'s: the board refuses a run while one stands. */
export const CONTRACT_FIX = "fix what the row says: the board refuses a run while a mismatch stands";

/** The plugin a block names, if the concern has one in force: the one section its provider row summarises. */
export const namedEntry = (concern: ConcernEntry): PluginEntry | undefined => concern.plugins.find((plugin) => plugin.enabled || plugin.installed);

/** Rows under a section's header. */
export const under = (section: string, rows: readonly Check[]): Check[] => rows.map((row) => ({ ...row, section }));

/** The machine checks a provider's row summarises beside its plugin's own rows. */
export type Machine = Readonly<{ terminal: readonly Check[] }>;

/** The board's health rows' and the reliability rows' figures `instanceState` and `settings` name, read with `deps` (A11-363, A11-366): asked once, of a running instance only, else null. */
export async function boardFiguresWhenRunning(instanceState: ServiceState, settings: TicketSettings | null, deps: DoctorDeps): Promise<HealthFigures | null> {
  return instanceState === "running" ? await deps.boardFigures(settings?.port ?? 4747) : null;
}

/** Where the repository is, per `ask`: the host's `hostPlace` reading, or `no-project` when no project is declared, or the first line of the reading's failure. */
export async function placeReading(ask: { noProject: boolean; deps: DoctorDeps }): Promise<HostPlaceReading> {
  return ask.noProject ? { kind: "no-project" } : await ask.deps.hostPlace().catch((cause: unknown): HostPlaceReading => ({ kind: "unreadable", reason: String((cause as Error)?.message ?? cause).split("\n")[0] }));
}

/** The rows for the wait days `deps` configures, dated by `deps`'s `now`: none when it configures none. */
export function waitDayRowsOf(deps: DoctorDeps): Check[] {
  return deps.waitDays === undefined ? [] : waitDayRows(deps.waitDays(), deps.now());
}

/** The rows for the spans `deps` configures, dated by `deps`'s `now`: none when it configures none. */
export function spanRowsOf(deps: DoctorDeps): Check[] {
  return deps.spans === undefined ? [] : spanRows(deps.spans(), deps.now());
}

/**
 * One FAIL row per old key the file still reads (A11-144): the key, and its place under `tickets.providers`. A host file with none is green here. The
 * fix is the same for every row, so the person runs it once.
 */
export function aliasChecks(settings: TicketSettings | null, deps: DoctorDeps): Check[] {
  if (settings === null) return [];
  const repair = deps.repairs === undefined ? undefined : aliasRepair(hostPathOf(deps));
  return settings.providers.aliases.map(({ old, new: place, stale }) => withRepair(failed(`alias ${old}`,
    `${old} is read as an alias; its place is ${place}${stale ? ", where its value already is, so it only needs removing" : ""}`, "atomaut doctor --fix"), repair));
}

/**
 * One check per provider (A11-144), named for it and its plugin and whether the plugin is disabled (A11-158), ok when every check it summarises passes. Its detail says where its settings came
 * from, so a block a machine does not have is said to take the default, and a disabled plugin says what the board does without it.
 */
export function providerRow(settings: TicketSettings, block: ProviderBlock, wrapped: readonly Check[], catalog: Catalog): Check {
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

/** What the publisher row adds when this machine publishes before review (`tickets.providers.publish.when`), so a person reading doctor sees that the channel hears of pull requests no reviewer has passed. */
const publishWhenWords = (settings: TicketSettings): string => (settings.publishWhen === "awaiting-review" ? ", publishing a run once it awaits only its review (when: awaiting-review)" : "");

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

/** The host file's text, or null when it cannot be read: the file a worker's `gh` account is named in. */
export function hostText(deps: DoctorDeps): string | null {
  try {
    return deps.readFile(hostPathOf(deps));
  } catch {
    return null;
  }
}

/** The host file's path, as every reader finds it. */
export function hostPathOf(deps: DoctorDeps): string {
  return hostFilePath(deps.env, deps.home, (file) => textOrNull(deps, file));
}

/**
 * The `flaky tests` row (A11-300): green while no test has flaked three times in seven days, and otherwise a WARNING (not a failure: the install works) that names each test with how many times it flaked and the fix. The chairman's
 * session files a ticket for each from this list; a worker never does. An unreadable flake log FAILS the row: it is not "nothing flaked". Null where there is no host file to name the board's state.
 */
export function flakyTestsCheck(settings: TicketSettings | null, deps: DoctorDeps): Check | null {
  if (settings === null) return null;
  const { limit, days, tests, unreadable } = deps.flakes(settings.stateDir);
  // An unreadable log is not an empty one: no flake is recorded over it. The repair moves it aside, so the board starts a new one (A11-500).
  if (unreadable !== undefined) return unreadableFlakesCheck(flakesPath(settings.stateDir), unreadable, deps.repairs);
  if (tests.length === 0) return ok("flaky tests", `no test has flaked ${limit} times in ${days} days`);
  const detail = tests.map(({ test, count, check }) => `${test} (${check}) flaked ${count} times`).join("; ");
  return warned("flaky tests", detail, `a test that flakes ${limit} times in ${days} days needs a fix: the chairman's session files a ticket for each one listed (${flakesPath(settings.stateDir)} holds the runs)`);
}

function unreadableFlakesCheck(path: string, unreadable: string, repairs: RepairSeams | undefined): Check {
  return withRepair(failed("flaky tests", unreadable, `mend or move ${path}: the board records no flake while it cannot be read, and the list of flaky tests is unknown`),
    repairs === undefined ? undefined : guardedRepair(`move ${path} aside, so the board starts a new flake log`, () => `moved ${path} to ${repairs.moveAside(path)}`));
}

export function nodeCheck(deps: DoctorDeps): Check {
  const version = deps.nodeVersion();
  const install = `install Node ${MIN_NODE_MAJOR} or newer from https://nodejs.org, or with your version manager (\`fnm install ${MIN_NODE_MAJOR}\`, \`nvm install ${MIN_NODE_MAJOR}\`)`;
  if (version === null) return failed("node", "no `node` on PATH", install);
  const major = Number(/^v?(\d+)\./.exec(version)?.[1]);
  return major >= MIN_NODE_MAJOR ? ok("node", version) : failed("node", `${version} is older than ${MIN_NODE_MAJOR}`, install);
}

/**
 * The `herdr` row and the `herdr version` row, read the way `diagnose` reads them and with no status file (HEY-19): what the rest of the report says of herdr is not asked. A herdr that is not on PATH is
 * the `herdr` row alone, as in the report.
 * @param deps the PATH lookup, the version of `herdr` read now, and the platform, CPU and environment the hand command names
 */
export function herdrRows(deps: Pick<DoctorDeps, "which" | "herdrVersion" | "platform" | "arch" | "env">): Check[] {
  const found = deps.which("herdr");
  return [herdrRow(found, deps), ...(found === null ? [] : herdrVersionCheck(deps, { kind: "absent" }))];
}

/**
 * One check per Chromium build, so each names what it lacks. A missing binary is fixed by the browser install, which the person runs; missing libraries by
 * `install-deps`, which runs as root and is never run from here (A11-151). `ticket:capture` needs both builds, so each is checked.
 */
export function chromiumChecks(deps: DoctorDeps): Check[] {
  const report = deps.chromium();
  if (report.unchecked !== null) return [withRepair(failed("chromium", `cannot be checked: ${report.unchecked}`, "run `atomaut update`, which installs this checkout's dependencies"), updateRepair(deps))];
  const { repairs } = deps;
  return report.builds.map((build) => {
    const label = BUILD_LABELS[build.build];
    if (buildStarts(build)) return ok(label, build.binary ?? "");
    if (build.binary === null) {
      return withRepair(failed(label, "no browser is installed", `run \`node ${PLAYWRIGHT_CLI} install chromium\``),
        repairs === undefined ? undefined : programRepair(repairs, { file: "node", args: [PLAYWRIGHT_CLI, "install", "chromium"] }));
    }
    // The system libraries install as root, which no repair is given (A11-151).
    const asRoot = `run \`sudo node ${PLAYWRIGHT_CLI} install-deps chromium\``;
    return withRepair(failed(label, `lacks ${build.missing.join(", ")}`, asRoot), { item: "access", says: `${asRoot} as root` });
  });
}

/** The fix for a herdr server that runs outside its service, or a service that is not registered. */
const MOVE_HERDR = "run `atomaut start herdr --move` at a quiet moment: it stops the server that runs outside the unit and starts the unit (every pane restarts once)";

/** Where the herdr server of the tickets session runs, for the herdr scope row: null, and not asked, without a host file or a registered instance. */
export function herdrPlaceOf(settings: TicketSettings | null, instanceState: ServiceState, deps: DoctorDeps): HerdrPlace | null {
  return settings === null || instanceState === "not-registered" ? null : deps.herdrPlace(settings.herdrSession);
}

/**
 * Where the herdr server of the tickets session runs (A11-169). It passes in `atomaut-herdr.service`, where a restart of the instance, the ui or the terminal never reaches it. It fails inside
 * the instance's cgroup (a restart of the instance ends every worker) and in the old transient scope, with the `--move` that fixes both. Checked only when the instance is registered and a host file
 * names the session.
 */
export function herdrScopeChecks(settings: TicketSettings | null, place: HerdrPlace | null, deps: DoctorDeps): Check[] {
  if (settings === null || place === null) return [];
  const session = settings.herdrSession;
  const service = registeredCheck("herdr", deps, { what: "it holds every worker's pane" });
  const scope = herdrScopeRow(place, { session, registered: service.ok }, deps);
  return [service, scope];
}

/** The "herdr scope" row for where the server of `session` runs. */
function herdrScopeRow(place: HerdrPlace, { session, registered }: { session: string; registered: boolean }, deps: DoctorDeps): Check {
  const name = "herdr scope";
  if (place.kind === "unknown") return ok(name, `could not be checked, so where herdr runs is not known: ${place.why}`);
  if (place.kind === "none") {
    return registered ? ok(name, `no herdr server runs for session ${session} yet; the herdr service is registered and starts it`)
      : withRepair(failed(name, `no herdr server runs for session ${session}, and the herdr service is not registered`, "run `atomaut start herdr`"), startRepair(deps, "herdr", "not-registered"));
  }
  if (place.kind === "unit") return ok(name, `the herdr server for session ${session} is in atomaut-herdr.service (${place.where}), so a restart of the instance, the ui or the terminal never reaches it`);
  const where = place.kind === "instance" ? `the instance's cgroup (${place.where}), the same place as the instance: a restart of the instance interrupts every worker`
    : `${place.where}, a scope the instance started: it survives a restart but is not the service, and carries the instance's working directory`;
  return withRepair(failed(name, `the herdr server for session ${session} is in ${where}`, MOVE_HERDR), toolRepair(deps, ["start", "herdr", "--move"], "restart"));
}

/**
 * A queued run that has waited more than two hours on the same ticket (A11-298): one warning row each, saying what it waits on and whether that ticket can move by itself. A wait is not a failure, so the row is `ok`, and
 * the fix is what ends the wait. Nothing when no run has waited that long, or the queue cannot be read.
 */
export function longWaitChecks(deps: DoctorDeps): Check[] {
  const now = deps.now();
  return (deps.longWaits() ?? []).map((wait) => warned(`long wait ${wait.key}`, longWaitSentence(wait, now), longWaitFix(wait)));
}

/** The watchdog service is registered, or a warning that a stalled board will wait for a person: the update registers it, and `--no-auto-update` or a ui-only machine leaves it to `atomaut start watchdog` (A11-363). */
export function watchdogCheck(deps: DoctorDeps): Check {
  const registered = registeredCheck("watchdog", deps, { what: "it restarts the instance when it stalls, checking every minute" });
  if (registered.ok) return registered;
  return registered.detail.includes("not registered")
    ? withRepair(warned("watchdog service", "the watchdog service is not registered, so a stalled board waits for a person to restart it", "run `atomaut start watchdog`"), startRepair(deps, "watchdog", "not-registered")) : registered;
}

/**
 * The board's health figures and the watchdog's record (A11-363): one WARN row for each thing `healthFlags` flags, or one `ok` row that says the figures read well. Asked only of a running instance, and nothing is said when it
 * serves no figures (a version from before them): the instance's own rows say it does not answer.
 */
export function boardHealthChecks(settings: TicketSettings | null, figures: HealthFigures | null, deps: DoctorDeps): Check[] {
  const watchdog = settings === null ? null : deps.watchdog(settings.stateDir);
  if (figures === null && watchdog === null) return [];
  const flags = healthFlags(figures, watchdog);
  if (flags.length === 0) return [ok("board health", figures === null ? "the watchdog has restarted nothing" : `loop p99 ${figures.loop.lastMinute.p99Ms} ms over the last minute and ${figures.loop.lastHour.p99Ms} ms over the last hour, and no call failure rate over ${CALL_FAILURES_WARN_PER_100}%`)];
  return flags.map((flag) => warned(`board ${flag.figure}`, flag.text, HEALTH_FIXES[flag.figure]));
}

/**
 * The open board-reliability tickets with their current figures (A11-366): one row each, a warning for a ticket whose figure is at its threshold now, one the board owes a reopen, or one that names no figure. The figures are the ones the
 * board health rows read, asked once of a running instance.
 */
export function reliabilityChecks(settings: TicketSettings | null, figures: HealthFigures | null, deps: DoctorDeps): Check[] {
  const watches = settings === null ? null : deps.reliabilityWatches(settings.stateDir);
  if (watches === null) return [];
  return reliabilityRows(watches, figures).map((row) => (row.warning ? warned(row.name, row.detail, row.fix ?? "") : ok(row.name, row.detail)));
}

/** A breaking update waiting on live runs (A11-169): said as it is, since a wait is not a failure. A record that cannot be read fails, because the instance starts no run while it stands. */
export function drainChecks(deps: DoctorDeps): Check[] {
  const drain = deps.drain();
  if (drain.kind === "none") return [];
  if (drain.kind === "unreadable") return [withRepair(failed("update drain", drain.why, "run `atomaut update`, which writes or removes it: the instance starts no run while it stands"), updateRepair(deps))];
  const { target, since, deadline, forcedAt } = drain.record;
  return [ok("update drain", forcedAt === undefined ? `draining to ${target} since ${since}: no new run starts, the live runs finish, and any still live at ${deadline} are stopped and re-queued`
    : `draining to ${target} since ${since}: the live runs were stopped and re-queued at ${forcedAt}, and the update applies next`)];
}

/**
 * herdr's side of the install (A11-184), asked only when `herdr` is on PATH. The `claude` and `codex` integrations FAIL when outdated or missing: they are how herdr knows each agent's state and
 * resumes its session. An integration this herdr build PREDATES (herdr prints no line for it -- `unknownToHerdr`) WARNS instead, with the herdr upgrade as the fix: the install command cannot
 * teach a herdr that does not know the name, and a failing row plus a repair every cycle is noise on a frozen fleet (PR review, 2026-12-06). herdr itself and each plugin atomaut installed WARN when behind the newest release the last `atomaut update` recorded; the installed side is read now, so a hand fix shows
 * at once, and no row makes a network call. An unreadable status file fails.
 */
export function herdrUpkeepChecks(deps: DoctorDeps): Check[] {
  const status = deps.herdrStatus();
  const rows = [...herdrIntegrationChecks(deps), ...herdrVersionCheck(deps, status), ...herdrPluginRows(deps, status), ...herdrCopiesChecks(deps.herdrPluginCopies?.() ?? null)];
  return status.kind === "unreadable"
    ? [...rows, withRepair(failed("herdr status", `the herdr status file cannot be read: ${status.why}`, "run `atomaut update`, which writes the file again, or check its permissions"), updateRepair(deps))]
    : rows;
}

function herdrIntegrationChecks(deps: DoctorDeps): Check[] {
  const installAll = `run ${HERDR_INTEGRATIONS.map((name) => `\`${integrationInstallCommand(name)}\``).join(" and ")}`;
  const read = deps.herdrIntegrations();
  if (read.status !== 0) {
    const why = (read.stderr || read.stdout).trim().split("\n")[0] || `exit ${read.status}`;
    return [withRepair(failed("herdr integrations", `\`herdr integration status\` cannot be read: ${why}`, installAll), integrationsRepair(HERDR_INTEGRATIONS, deps))];
  }
  return integrationStates(read.stdout).map((state) => integrationCheck(state, deps));
}

/** The doctor row for one herdr integration `state`, with the repair `deps` can run: current passes, one this herdr build predates warns with the herdr upgrade, else it fails. */
function integrationCheck(state: ReturnType<typeof integrationStates>[number], deps: DoctorDeps): Check {
  const row = `herdr ${state.name} integration`;
  if (state.state === "current") return ok(row, state.detail);
  if (unknownToHerdr(state)) return warned(row, `not listed by herdr: this herdr build predates the ${state.name} integration, so no ${state.name} worker can run on it`, pinnedHerdrStep(deps));
  return withRepair(failed(row, state.detail, `run \`${integrationInstallCommand(state.name)}\`, which \`atomaut update\` also runs`), integrationsRepair([state.name], deps));
}

/** herdr's version against the one this release pins (A11-223): a different one, older or newer, warns. The newest release the last `atomaut update` saw is told for information only. */
function herdrVersionCheck(deps: Pick<DoctorDeps, "herdrVersion" | "platform" | "arch" | "env">, status: HerdrStatusFile): Check[] {
  const name = "herdr version";
  const installed = herdrVersionOf(deps.herdrVersion() ?? "");
  if (installed === null) return [ok(name, "herdr's version could not be read")];
  // The pin moves only as one deliberate whole-fleet run, and the restart ends every pane: frozen (A11-500).
  if (installed !== TOOL_HERDR_VERSION) return [withRepair(warned(name, `herdr ${installed}, this release pins ${TOOL_HERDR_VERSION}`, pinnedHerdrStep(deps)), { item: "frozen", says: pinnedHerdrStep(deps) })];
  const newest = status.kind === "status" && "newest" in status.status.herdr ? status.status.herdr.newest : null;
  const out = newest !== null && herdrBehind(installed, newest) ? ` (herdr ${newest} is out; the pin moves with an atomaut release)` : "";
  return [ok(name, `herdr ${installed}, the version this release pins${out}`)];
}

/** What a herdr plugin row reads, and what its repair runs on. */
type PluginRowDeps = Pick<DoctorDeps, "herdrPlugins" | "exists" | "realpath" | "repairs">;

/**
 * One row for each plugin of `HERDR_PLUGINS` that herdr lists (A11-287). It FAILS when the plugin's build is gone from its folder (A11-469: herdr lists it, and it cannot run), and while the last `atomaut update`
 * recorded a step that did not take for the newest release (the update said so once); it WARNS when the plugin is behind that release or an older copy of it is still listed, and is ok
 * at the newest release with one copy. A plugin that is not installed has no row.
 * Exported so a command can read these rows from a stand-in (HEY-29).
 * @param deps herdr's `plugins.json`, the look into a plugin's folder, and the repairs a row may carry
 * @param status what the last `atomaut update` recorded of the newest releases
 */
export function herdrPluginRows(deps: PluginRowDeps, status: HerdrStatusFile): Check[] {
  return HERDR_PLUGINS.flatMap((repo) => {
    const found = pluginEntries(deps.herdrPlugins(), repo);
    if (found === null) return [];
    const [name, at] = [`herdr plugin ${repo}`, describeInstalled(found.current)];
    const missing = missingBuild(found.current, deps);
    if (missing.length > 0) return [unbuiltCheck({ repo, copy: found.current, missing }, deps)];
    const recorded = status.kind === "status" ? status.status.plugins.find((entry) => entry.repo === repo) : undefined;
    const stale = herdrStaleCheck(name, at, found.stale);
    if (recorded === undefined) return [stale ?? ok(name, `at ${at}; the newest release is not known until \`atomaut update\` has run`)];
    if (!("newest" in recorded)) return [stale ?? ok(name, `at ${at}; the newest release could not be read: ${recorded.why}`)];
    if (recorded.failed !== undefined && stillOwed(recorded.failed, recorded.newest, found.current)) return [failedStepCheck({ repo, name, where: `at ${at}, the newest release is ${recorded.newest}` }, recorded.failed, deps)];
    if (isBehind(found.current, recorded.newest)) return [warned(name, `at ${at}, the newest release is ${recorded.newest}`, `run \`atomaut update\`, which moves it, or \`${pluginInstallCommand(repo, recorded.newest)}\``)];
    return [stale ?? ok(name, `at ${at}, which is the newest release`)];
  });
}

/** Whether `step`, recorded as not taking, is still to be taken for `newest`. An install is over once `copy`, which the caller found built, is at that release: a repair or a hand fix took. */
const stillOwed = (step: Readonly<{ command: string; tag: string }>, newest: string, copy: InstalledPlugin): boolean => step.tag === newest && (!isInstallCommand(step.command) || isBehind(copy, newest));

/**
 * The row of a plugin step the last update recorded as not taking for the newest release, with the plugin `where` it is. The update tries a restart or an uninstall again each run (A11-500), so their repair is
 * `atomaut update`; it does not run an install again for the release (HEY-78), so that repair installs it here.
 * @param plugin the plugin as `repo`, the row's `name`, and `where` the plugin is with its newest release
 * @param step the recorded step: its `command`, the release `tag` it was for, and herdr's `output`
 * @param deps what the repair runs on
 */
function failedStepCheck(plugin: Readonly<{ repo: string; name: string; where: string }>, step: Readonly<{ command: string; tag: string; output: string }>, deps: Pick<DoctorDeps, "repairs">): Check {
  const [{ repo, name, where }, { command, tag, output }] = [plugin, step];
  const installs = isInstallCommand(command);
  const next = installs ? "`atomaut update` does not run it again for this release" : "`atomaut update` tries it again each run";
  const row = failed(name, `${where}, and \`${command}\` did not take: ${output.split("\n").at(-1)}`, `run \`${command}\` by hand and read its output; ${next}, and stops reporting this once it takes`);
  return withRepair(row, installs ? installRepair(deps, repo, tag) : updateRepair(deps));
}

/** The warning for older copies of a plugin that a renamed manifest id left listed, or undefined when there are none. */
function herdrStaleCheck(name: string, at: string, stale: readonly InstalledPlugin[]): Check | undefined {
  if (stale.length === 0) return undefined;
  const ids = stale.map(({ pluginId }) => pluginId);
  return warned(name, `at ${at}, and an older copy is still listed: ${ids.join(", ")}`, `run ${ids.map((id) => `\`${pluginUninstallCommand(id)}\``).join(" and ")}, which \`atomaut update\` also runs`);
}

/** The hour beyond `tickets.updateMaxDeferHours` a breaking update has to apply in before `doctor` calls the install late (A11-90, A11-169). */
export const warned = (name: string, detail: string, fix: string): Check => ({ name, ok: true, detail, fix, warning: true });

const UPDATE_GRACE_HOURS = 1;

/**
 * How far behind the newest release the install is, and since when (A11-90). An update applies within minutes (A11-169), so it fails once the install has been behind past `updateMaxDeferHours` plus an
 * hour of grace while no breaking update is draining: the ten-minute update should have moved it by then. The status file is what the update last saw, and the local tags count the releases between.
 */
export function updateLagCheck(maxDeferHours: number, deps: DoctorDeps): Check {
  const name = "update lag";
  const file = deps.updateStatus();
  if (file.kind === "absent") return ok(name, "no update has checked this install yet, so how far behind the latest release it is not known");
  if (file.kind === "unreadable") return withRepair(failed(name, `the update status file cannot be read: ${file.why}`, "run `atomaut update`, which writes the file again, or check its permissions"), updateRepair(deps));
  const status = file.status;
  if (status.channel === "main") return ok(name, `follows main at ${status.installed}, which has no release to lag behind`);
  const { installed, latest } = status;
  if (!isReleaseTag(installed)) {
    return withRepair(failed(name, `installed at ${installed}, which is not a release`, "run `atomaut update` to move it to the newest release"), updateRepair(deps));
  }
  if (!isReleaseTag(latest)) return withRepair(failed(name, `latest is ${latest}, which is not a release`, "run `atomaut update` to check for the newest release again"), updateRepair(deps));
  if (compareReleaseTags(latest, installed) <= 0) return ok(name, `installed ${installed}, which is the latest release`);
  // The newest release may not be among the tags this install holds yet, so it is counted in either way.
  const releases = new Set([...deps.releaseTags(), latest]);
  const behind = [...releases].filter((tag) => compareReleaseTags(tag, installed) > 0 && compareReleaseTags(tag, latest) <= 0).length;
  const detail = `installed ${installed}, latest ${latest}: ${behind} ${behind === 1 ? "release" : "releases"} behind, since ${status.latestSince}`;
  const drain = deps.drain();
  if (drain.kind === "draining") return ok(name, `${detail}; draining: a breaking update waits on live runs until ${drain.record.deadline}`);
  const limit = (maxDeferHours + UPDATE_GRACE_HOURS) * HOUR_MS;
  return deps.now() - Date.parse(status.latestSince) > limit
    ? withRepair(failed(name, `${detail}; the update that runs every ten minutes should have moved it by now`, "run `atomaut update`, then check `atomaut status auto-update`"), updateRepair(deps))
    : ok(name, detail);
}

/** The repair that runs `atomaut update`, which the update itself never runs (A11-500). */
const updateRepair = (deps: Pick<DoctorDeps, "repairs">): Repair | undefined => toolRepair(deps, ["update"], "update");

/** `tickets.terminal` points at this machine's terminal service, which is registered and answers its health route. */
export async function terminalChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  const address = settings?.terminal ?? null;
  const onboard = "run `atomaut onboard`, which installs herdr web ui, writes `tickets.terminal` and starts the terminal service";
  if (address !== null && loopbackPort(address) === null) return [ok("terminal address", `tickets.terminal is ${address}, served by another machine`)];
  const port = loopbackPort(address) ?? DEFAULT_TERMINAL_PORT;
  const state = deps.serviceState("terminal");
  const registered = registeredCheck("terminal", deps, { state });
  const answering = await deps.healthy(port);
  return [
    address === null
      ? withRepair(failed("terminal address", "tickets.terminal is not set, so the board links no run to its terminal", onboard), terminalAddressRepair(deps))
      : ok("terminal address", `tickets.terminal is ${address}`),
    registered.ok ? registered : { ...registered, fix: `${registered.fix}; if it refuses, ${onboard}` },
    answering
      ? ok("terminal answering", `http://127.0.0.1:${port}/api/health answers`)
      : withRepair(failed("terminal answering", `nothing answers http://127.0.0.1:${port}/api/health`, "read the terminal service's log (`journalctl --user -u agent-org-terminal` on Linux, `~/.atomaut/logs/terminal.log` on macOS), then run `atomaut start terminal`"),
        startRepair(deps, "terminal", state)),
  ];
}

/** Whether `name` is registered, and loads: a unit systemd refuses is said with the line it refused. */
export function registeredCheck(name: ServiceName, deps: DoctorDeps, { what = "", state = deps.serviceState(name) }: Readonly<{ what?: string; state?: ServiceState }> = {}): Check {
  const problem = deps.unitProblem(name);
  if (problem !== null) return withRepair(failed(`${name} service`, problem, `run \`atomaut start ${name}\`, which writes the unit again`), startRepair(deps, name, state));
  return state === "not-registered"
    ? withRepair(failed(`${name} service`, `the ${name} service is not registered`, `run \`atomaut start ${name}\``), startRepair(deps, name, state))
    : ok(`${name} service`, `the ${name} service is registered and ${state}${what === "" ? "" : `: ${what}`}`);
}

/**
 * Whether `name` is registered, and whether its port answers. The port is asked either way: a service started by hand answers without being
 * registered, and saying nothing answers then sends the person after a problem they do not have.
 */
export async function serviceChecks(name: ServiceName, port: number, state: ServiceState, deps: DoctorDeps): Promise<Check[]> {
  const problem = deps.unitProblem(name);
  const answering = await deps.answers(port);
  const start = `run \`atomaut start ${name}\``;
  const notRegistered = answering
    ? failed(`${name} service`, `the ${name} service is not registered, but something answers on port ${port}: probably one started by hand`,
      `stop the one started by hand, then ${start}, so it starts at login and restarts after a crash`)
    : withRepair(failed(`${name} service`, `the ${name} service is not registered`, start), startRepair(deps, name, state));
  // A service started by hand answers on the port: which process to stop is not known here, so that row has no repair.
  return [
    problem !== null ? withRepair(failed(`${name} service`, problem, `${start}, which writes the unit again`), startRepair(deps, name, state))
      : state === "not-registered" ? notRegistered : ok(`${name} service`, `the ${name} service is registered and ${state}`),
    answering
      ? ok(`${name} answering`, `http://127.0.0.1:${port} answers`)
      : withRepair(failed(`${name} answering`, `nothing answers on http://127.0.0.1:${port}`, state === "running" ? `read the service's log, then ${start} to restart it` : start), startRepair(deps, name, state)),
  ];
}

/**
 * The repair of a service row: `atomaut start <name>`, which writes the unit again and starts it. Starting a RUNNING instance restarts it, and a herdr server in its cgroup ends with it, so that start waits for no
 * live run; one that is not running has no run to interrupt (the watchdog restarts a stalled one meanwhile). A service that is NOT RUNNING, stopped or never registered, may be a person's choice (`atomaut stop`,
 * `onboard --no-terminal` or `--no-auto-update`, a machine that runs only the ui), so the update does not start it, and `doctor --fix` does. `state` is the service's state as the row read it.
 */
const startRepair = (deps: DoctorDeps, name: ServiceName, state: ServiceState): Repair | undefined =>
  toolRepair(deps, ["start", name], startRuns(name, state));

/** The repair that runs `atomaut <args>`, or undefined on a machine whose deps give no repairs. */
export const toolRepair = (deps: Pick<DoctorDeps, "repairs">, args: readonly string[], runs?: RepairRuns): Repair | undefined => (deps.repairs === undefined ? undefined : agentOrgRepair(deps.repairs, args, runs));

/**
 * The report's text. A row with a `section` is printed under that section's header, indented, the header once for the rows that follow each other (A11-163): the plugins are sections,
 * and the machine's checks stand outside them.
 */
export function report(checks: readonly Check[]): string {
  const lines: string[] = [];
  for (const [index, check] of checks.entries()) {
    if (check.section !== checks[index - 1]?.section && check.section !== undefined) lines.push(check.section);
    lines.push(...rowText(check).split("\n").map((line) => (check.section === undefined ? line : `  ${line}`)));
  }
  return lines.join("\n");
}
