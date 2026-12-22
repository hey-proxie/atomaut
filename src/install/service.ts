// @ts-check
// module: start, stop and status -- run an atomaut service (`herdr`, `instance`, `ui`, `terminal`, `auto-update`, `watchdog` or `listener`) as a launchd user agent on macOS or a systemd user unit on Linux
//
// A SERVICE IS A NAME AND THE PROGRAM IT RUNS. `instance` runs `ticket:serve` (the queue and the workers) and `ui` runs `ticket:ui` (the page), each
// looked up in `commands.ts`'s table: a service whose command the table does not hold is refused by name, so a checkout older than the split says so
// and starts nothing. `terminal` runs herdr web ui against ticket mode's herdr session (`terminal.ts`), so the board can link each run to its live
// worker (A11-66). `auto-update` runs `atomaut update` every ten minutes: on a ticket-mode machine nothing else moves the tool (the org's gate used
// to), so a merged fix never reached the running instance. Update restarts a service only when `current` moved, so a run with nothing new restarts
// nothing. `atomaut stop auto-update` is the opt-out, and the channel it follows is `<home>/update-channel` (`release`, or `main`), which onboard writes.
//
// HERDR IS A SERVICE OF ITS OWN (A11-169). `herdr` runs `herdr --session <tickets.herdrSession> server` and holds every worker's pane. The instance and the terminal `Want=` and start `After=` it,
// so starting either starts it, and nothing `Requires=`, `BindsTo=` or `PartOf=` it, so a restart of the instance, the ui or the terminal never reaches it: that is the whole of "an update
// lands while workers run". `start herdr` starts the unit and never restarts it (a restart ends every pane); `start herdr --move` is the one move from a server started outside the
// unit (`herdr-move.ts`). Its working directory is the agent-org home, never a tool folder, because a version folder can be pruned.
//
// A UNIT SYSTEMD REFUSES IS SAID, WITH WHY (A11-67). A unit with a setting systemd cannot read loads as `bad-setting` and never starts, and
// `systemctl is-active` says only `inactive`. `unitProblem` asks systemd for the load state and, for a bad one, asks `systemd-analyze verify` for
// the line it refused, so `status` and `doctor` print the reason, and the fix is `atomaut start`, which writes the unit again.
//
// WHY NOT `host-units.ts`: its templates are rendered from a project's declaration (a unit prefix, the project's checkout, the org's `gh` routing), and
// `host:install` installs every template it ships. A person running ticket mode on a laptop has no project, and an org host must not start a board
// because a template appeared. So the unit is written here, from the host file's path, the tool's checkout and this process's `node` and `PATH`.
//
// NO SECRET IS IN A UNIT. The unit names the host file, and the board reads the tracker key from where the host file says.
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { COMMANDS } from "../commands.ts";
import { readOrNull, TOOL_ROOT } from "./paths.ts";
import { toolEntryOf, UPDATE_INTERVAL_SECONDS } from "./tool-versions.ts";
import { IO_NOT_DELEGATED } from "./service-memory.ts";
import type { MoveDeps } from "./herdr-move.ts";
import { writeAtomic } from "./write-atomic.ts";
import { ServiceRefusal } from "./service-refusal.ts";
import { REFUSED_EXIT } from "./refused-exit.ts";
import { SERVICE_NAMES, must, runWithin, unitFor, unitOrNull, unitProblem } from "./service-m1.ts";
import type { Run, RunResult, ServiceDeps, ServiceName, Unit } from "./service-m1.ts";
import { bootoutAndWait, bootstrap, installUnit, launchdTarget, servedAt, startService, stopLaunchd } from "./service-m2.ts";
import type { Served } from "./service-m2.ts";
export { TailnetRefusal, keepRunsSlice, migrateRenamedUnits, oldUnitNames, prepareUnit, reloadService, restartService, runAutoUpdateNow, startService } from "./service-m2.ts";
export type { Started } from "./service-m2.ts";
export { CLAUDE_ENV_LINE, CLAUDE_ENV_UNITS, SERVICE_COMMANDS, SERVICE_NAMES, WATCHDOG_INTERVAL_SECONDS, herdrSessionOfHost, runWithin, servicePath, unitFor, unitProblem, updateChannel, updateChannelPath } from "./service-m1.ts";
export type { Companion, Run, RunResult, ServiceDeps, ServiceName, Unit, UpdateChannel } from "./service-m1.ts";

export { ServiceRefusal };

/** The services that run the tool's code, which `update` restarts once `current` has moved. herdr is never restarted by an update; the terminal runs the plugin's, and the updater is the one moving it. */
export const TOOL_SERVICES: readonly ServiceName[] = Object.freeze(["instance", "ui", "listener"]);
export { UPDATE_INTERVAL_SECONDS };
export type ServiceState = "not-registered" | "stopped" | "running";

/** The longest one `launchctl`, `systemctl` or `herdr` call may take: the limit `agent-tool-update.ts` gives herdr. A call that passes it is killed and answers a non-zero result that says so. */
const RUN_TIMEOUT_MS = 120_000;

const defaultRun: Run = (file, args) => runWithin(file, args, RUN_TIMEOUT_MS);

/**
 * Load the plist just written for a job that is running (an interval job: loaded), since a loaded job keeps the plist it was loaded with (A11-266): booted out, waited for, and bootstrapped. A job that is not loaded is left as it is,
 * for `atomaut start`, and herdr is never booted out, because that ends every worker's pane. @returns whether the job was loaded again. REFUSES, as `bootoutAndWait` and `bootstrap` do, when launchctl does
 */
export function reloadRewrittenLaunchd(name: ServiceName, unit: Unit, deps: ServiceDeps): boolean {
  const agent = { name, unit, deps };
  // `serviceState` counts an interval job as running while it is loaded and a daemon only while it runs: a daemon that exited and was left loaded is not started by this.
  if (name === "herdr" || serviceState(name, deps) !== "running") return false;
  bootoutAndWait(agent);
  bootstrap(agent);
  return true;
}

/** The one call that says whether a registered service runs, and how its result is read; `not-registered` when no call is needed (A11-478: shared by the synchronous and asynchronous reads). */
type StateProbe = "not-registered" | Readonly<{ file: "launchctl" | "systemctl"; args: string[]; stateOf: (result: RunResult) => ServiceState }>;

/** Whether `name` is registered, and if so whether it runs. A service this version or this platform cannot run is not registered. */
export function serviceState(name: ServiceName, deps: ServiceDeps): ServiceState {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(deps.run(probe.file, probe.args));
}

/** How to tell whether `name` runs. A service this version or this platform cannot run is not registered. */
function stateProbe(name: ServiceName, deps: ServiceDeps): StateProbe {
  const unit = unitOrNull(name, deps);
  if (unit === null || !deps.exists(unit.path)) return "not-registered";
  if (unit.manager === "launchd") {
    // An interval job is between runs nearly always: loaded is as running as it gets.
    return { file: "launchctl", args: ["print", launchdTarget(unit, deps)],
      stateOf: (printed) => {
        const running = printed.status === 0 && (unit.interval || /^\s*state = running\s*$/m.test(printed.stdout));
        return running ? "running" : "stopped";
      } };
  }
  return { file: "systemctl", args: ["--user", "is-active", unit.id], stateOf: (result) => (result.stdout.trim() === "active" ? "running" : "stopped") };
}

/** {@link serviceState}, with its one `launchctl` or `systemctl` call made through `runAsync`, so a caller on the board thread holds no loop while it runs (A11-478). */
export async function serviceStateAsync(name: ServiceName, deps: ServiceDeps, runAsync: (file: "launchctl" | "systemctl", args: readonly string[]) => Promise<RunResult>): Promise<ServiceState> {
  const probe = stateProbe(name, deps);
  return probe === "not-registered" ? probe : probe.stateOf(await runAsync(probe.file, probe.args));
}

/**
 * Register a service the exposure never serves and start it, synchronously (A11-363): what `update` does for the `watchdog` on a machine that has the instance and not the watchdog.
 * {@link startService} does the same and is asynchronous only for the exposure.
 */
export function registerService(name: Exclude<ServiceName, "ui" | "terminal">, deps: ServiceDeps): void {
  installUnit(name, unitFor(name, deps), deps);
}

/** What {@link reapplyServes} found at one served service's port: this board's entry already there, put back, another's (left alone), or a port it could not read or serve. */
export type ServeCheck = Readonly<{ service: "ui" | "terminal"; state: "present" | "reapplied" | "foreign" | "refused"; port: number | null; why?: string }>;

/** The services the exposure serves, in the order they are checked. */
const SERVED_SERVICES = ["ui", "terminal"] as const;

/**
 * Put back the board's and the terminal's serves that are gone (A11-279). The exposure's serves were set only when `atomaut start` ran, so a host that restarted, a tailscaled that restarted, or a `tailscale serve` that removed them left
 * every terminal link dead until a person served them again (2026-10-25: twice). For each service the exposure serves that is REGISTERED AND RUNNING (a service `atomaut stop` stopped keeps its unit file, and its serve was removed on purpose): a port with this board's entry is left as it is, a free port is served again, and a
 * port another entry holds (or that is open to the internet) is reported and never touched. A host the readers refuse, an exposure that is not ready, and a serve that fails are each one `refused` check with the sentence to act on. NEVER
 * THROWS: it runs inside the instance's tick. A service that is not registered or not running, and a host on `local`, have no check.
 */
export async function reapplyServes(deps: ServiceDeps): Promise<readonly ServeCheck[]> {
  const checks: ServeCheck[] = [];
  for (const name of SERVED_SERVICES) {
    const check = await checkServe(name, deps);
    if (check !== null) checks.push(check);
  }
  return checks;
}

/** The serve check of `name`, or null when there is none to make. Whatever throws while `deps` are asked is a `refused` check. */
async function checkServe(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  try {
    if (serviceState(name, deps) !== "running") return null;
    return await reapplyOne(name, deps);
  } catch (err) {
    return { service: name, state: "refused", port: null, why: err instanceof Error ? err.message : String(err) };
  }
}

/** The serve check of one running service that the exposure serves: its entry is looked at, and put back when the port is free. PRESENT is the answer for this board's own entry; a port another entry holds is `foreign` and is never touched. */
async function reapplyOne(name: "ui" | "terminal", deps: ServiceDeps): Promise<ServeCheck | null> {
  const served = await servedAt(name, deps);
  if (served === null) return null;
  const { exposure, port, local } = served;
  const not = (why: string): ServeCheck => ({ service: name, state: "refused", port, why });
  const unready = exposure.readiness();
  if (unready !== null) return not(unready);
  const state = exposure.portState(port, local);
  if (state.kind === "ours" && !state.funnel) return { service: name, state: "present", port };
  if (state.kind !== "free" || state.funnel) return { service: name, state: "foreign", port, why: exposure.claim(port, local, name) ?? `port ${port} serves ${state.proxy ?? "another entry"}` };
  const result = exposure.serve(port, local);
  return result.status === 0 ? { service: name, state: "reapplied", port } : not(result.refusal ?? result.stderr);
}

/**
 * How long `name`'s unit has been active, in ms, or null when it is not running (A11-363): the watchdog leaves an instance that is still starting alone, and one a person stopped. `uptimeMs` is how long the machine has been up,
 * which systemd's monotonic timestamp is measured against. A launchd job is not timed (its job restarts it by itself), so it reads as long active.
 */
export function activeForMs(name: ServiceName, deps: ServiceDeps, uptimeMs: number): number | null {
  if (serviceState(name, deps) !== "running") return null;
  const unit = unitFor(name, deps);
  if (unit.manager !== "systemd") return Infinity;
  const since = Number(deps.run("systemctl", ["--user", "show", "--property=ActiveEnterTimestampMonotonic", "--value", unit.id]).stdout.trim());
  return Number.isFinite(since) && since > 0 ? Math.max(0, uptimeMs - since / 1000) : Infinity;
}

const STATE_WORDS: Readonly<Record<ServiceState, string>> = { "not-registered": "not registered", stopped: "stopped", running: "running" };
/** `status`'s exit code when the service does not run, as an init script's `status` answers. */
const NOT_RUNNING = 3;

/** `atomaut start|stop|status [herdr|instance|ui|terminal|auto-update]`, and `start herdr --move`. @returns the exit code */
export async function main(argv: string[], deps: ServiceDeps = defaultServiceDeps(), out: Pick<Console, "log" | "error"> = console, moveDeps?: MoveDeps): Promise<number> {
  try {
    return await runAction(argv, { deps, out, moveDeps });
  } catch (err) {
    out.error(`atomaut: ${(err as Error).message}`);
    return REFUSED_EXIT;
  }
}

/** What an action runs with: the machine's seams, where its lines go, and a test's seams for the move of herdr. */
type Cli = Readonly<{ deps: ServiceDeps; out: Pick<Console, "log" | "error">; moveDeps?: MoveDeps }>;

/** Runs the action `argv` names with `cli`. @returns the exit code */
async function runAction(argv: string[], cli: Cli): Promise<number> {
  const { action, name, move } = commandLineOf(argv);
  if (action === "start" && name === "herdr") return startHerdrService({ move }, cli);
  if (action === "start") return startAndReport(name, cli);
  if (action === "stop") return stopAndReport(name, cli);
  if (action === "status") return reportStatus(name, cli);
  throw new ServiceRefusal(`\`${action ?? ""}\` is not start, stop or status`);
}

/** The action, the service and `--move` that `argv` gives. REFUSES a second service, an unknown one, and `--move` on anything but `start herdr`. */
function commandLineOf(argv: string[]) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { move: { type: "boolean", default: false } } });
  const [action, word, ...extra] = positionals;
  if (extra.length > 0) throw new ServiceRefusal(`one service at a time, and \`${extra.join(" ")}\` is extra`);
  const name = serviceName(word);
  if (values.move && !(action === "start" && name === "herdr")) throw new ServiceRefusal("--move is for `atomaut start herdr`, which moves a herdr server that runs outside its unit");
  return { action, name, move: values.move };
}

/**
 * `start herdr` has its own path, over `deps`, saying to `out`: a server outside the unit is refused unless `move`, and a start never restarts the one in the unit. `moveDeps` are a test's.
 * `herdr-move.ts` is a DYNAMIC import, and it imports this file: this file must never be an entry module again (`service-cli.ts` is), or the import waits on the entry's own `await main()` and nothing settles (A11-225).
 */
async function startHerdrService({ move }: Readonly<{ move: boolean }>, { deps, out, moveDeps }: Cli): Promise<number> {
  const { defaultMoveDeps, startHerdr } = await import("./herdr-move.ts");
  const started = await startHerdr({ move }, moveDeps ?? defaultMoveDeps(deps), (line) => out.log(line));
  // `--move` ends on its own result line, said by `startHerdr` after its four steps.
  if (!move) out.log(`started the herdr service (${started.manager} ${started.id}), logging to ${started.log ?? "`journalctl --user -u atomaut-herdr`"}`);
  for (const line of ioWeightWarning(deps)) out.error(`atomaut: ${line}`);
  return 0;
}

/**
 * The warning `start` and `update` print on a Linux host whose user manager is not delegated the io controller (HEY-159), or none: there `IOWeight` is written and does nothing. Read through `deps`; a manager whose
 * delegation cannot be read is not warned about, since the file's absence says nothing.
 */
export function ioWeightWarning(deps: ServiceDeps): readonly string[] {
  if (deps.platform !== "linux") return [];
  const controllers = deps.read(`/sys/fs/cgroup/user.slice/user-${deps.uid}.slice/user@${deps.uid}.service/cgroup.subtree_control`);
  return controllers === null || controllers.split(/\s+/).includes("io") ? [] : [IO_NOT_DELEGATED];
}

async function startAndReport(name: ServiceName, { deps, out }: Cli): Promise<number> {
  const unit = await startService(name, deps);
  const journal = unit.companion === null ? unit.id : basename(unit.companion.path);
  const where = unit.address === null ? "" : `, served at ${unit.address}`;
  out.log(`started the ${name} service (${unit.manager} ${unit.id})${where}${unit.log ? `, logging to ${unit.log}` : `, logging to \`journalctl --user -u ${journal}\``}`);
  if (name === "instance") for (const line of ioWeightWarning(deps)) out.error(`atomaut: ${line}`);
  return 0;
}

async function stopAndReport(name: ServiceName, { deps, out }: Cli): Promise<number> {
  await stopService(name, deps);
  const panes = name === "herdr" ? "; every pane and agent it held ended" : "";
  out.log(`stopped the ${name} service${panes}; it will not start at login until \`atomaut start ${name}\``);
  return 0;
}

function reportStatus(name: ServiceName, { deps, out }: Cli): number {
  const state = serviceState(name, deps);
  const unit = unitFor(name, deps);
  const problem = unitProblem(name, deps);
  out.log(`${name}: ${STATE_WORDS[state]} (${unit.manager} ${unit.id})${problem === null ? "" : `. ${problem}. \`atomaut start ${name}\` writes the unit again`}`);
  return state === "running" ? 0 : NOT_RUNNING;
}

/**
 * Stop the service and keep it from starting at login. The unit file stays, so `start` and `doctor` still find it. A page or terminal that
 * the exposure serves then loses its own entry, and nothing else.
 */
export async function stopService(name: ServiceName, deps: ServiceDeps): Promise<void> {
  const unit = unitFor(name, deps);
  if (!deps.exists(unit.path)) throw new ServiceRefusal(`the ${name} service is not registered. \`atomaut start ${name}\` registers and starts it.`);
  if (unit.manager === "launchd") {
    stopLaunchd({ name, unit, deps });
  } else {
    must(deps.run("systemctl", ["--user", "disable", "--now", unit.id]), `systemctl --user disable --now ${unit.id}`);
  }
  const served = await servedAt(name, deps);
  if (served !== null) removeServe(served);
}

/** Removes this service's own entry from the exposure, once the service has stopped. Only that port's entry is removed, and only when it still proxies to this service. */
function removeServe(served: Served): void {
  const left = `the ${served.name} service is stopped, but its entry on port ${served.port} was not removed`;
  if (portStateOrRefuse(served, left).kind !== "ours") return;
  const removed = served.exposure.unserve(served.port, { local: served.local });
  if (removed.status !== 0) throw new ServiceRefusal(`${left}: ${removed.refusal ?? removed.stderr}`);
}

/** The state of the port `served` is on. REFUSES, after what was `left` undone, an exposure that cannot say. */
function portStateOrRefuse(served: Served, left: string) {
  try {
    return served.exposure.portState(served.port, served.local);
  } catch (err) {
    throw new ServiceRefusal(`${left}: ${(err as Error).message}`);
  }
}

/** The service name a command line gives, `instance` when it gives none. REFUSES any other word. */
export function serviceName(word: string | undefined): ServiceName {
  if (word === undefined) return "instance";
  if ((SERVICE_NAMES as readonly string[]).includes(word)) return word as ServiceName;
  throw new ServiceRefusal(`\`${word}\` is not a service. Services: ${SERVICE_NAMES.join(", ")}`);
}

export function defaultServiceDeps(): ServiceDeps {
  return Object.freeze({
    platform: process.platform, env: process.env, home: homedir(), uid: userInfo().uid, node: process.execPath, toolRoot: toolEntryOf(TOOL_ROOT),
    run: defaultRun, exists: existsSync, read: readOrNull, write: (path, text) => writeAtomic(path, text, 0o644), commands: COMMANDS,
    user: userInfo().username,
  });
}
