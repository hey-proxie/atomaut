// @ts-check
/** Loads, boots out, stops and checks the launchd jobs of the services, and the old-named jobs a rename leaves behind. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ServiceRefusal } from "../service-refusal.ts";
import { serviceState } from "./service-state.ts";
import { launchdTarget } from "./unit-files.ts";
import { UPDATER, type LaunchdAgent, type RunResult, type ServiceDeps, type ServiceName, type Unit } from "./service-types.ts";

const BOOTOUT_WAIT_SECONDS = 25;
/** How long a bootout is waited for: launchd gives a job `ExitTimeOut` (20 s by default) to exit before it kills it, so a little longer than that. */
const BOOTOUT_WAIT_MS = BOOTOUT_WAIT_SECONDS * 1000;
const BOOTOUT_POLL_MS = 250;

/** `launchctl bootout` exits with these when the label is not loaded (3: no such process, 113: could not find service): the state it was asked for. */
export const LABEL_NOT_LOADED: readonly (number | null)[] = [3, 113];

/** The line launchctl ends a failed bootstrap with, which sends a person to `sudo` for what a user agent never needs it for. */
const ROOT_ADVICE = /^Try re-running the command as root for richer errors\.?$/im;

const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** What a launchd failure was doing, which picks the sentence that says what did not happen and the one command that undoes the failure. */
type LaunchdStep = "enable" | "disable" | "stop" | "restart" | "register";
const LAUNCHD_PROBLEM: Readonly<Record<LaunchdStep, string>> = { enable: "could not be enabled", disable: "could not be disabled", stop: "did not stop", restart: "did not restart", register: "did not load" };

/** A launchctl command that failed: the step it was part of, the command line, and what launchctl said. */
type LaunchdFailure = Readonly<{ step: LaunchdStep; command: string; said: string }>;

export const isLoaded = ({ unit, deps }: LaunchdAgent) => deps.run("launchctl", ["print", launchdTarget(unit, deps)]).status === 0;

export const bootstrap = (agent: LaunchdAgent) => launchctlMust(agent, "register", ["bootstrap", `gui/${agent.deps.uid}`, agent.unit.path]);

/** Runs `launchctl <args>`. REFUSES, in {@link launchdRefusal}'s words, any exit but 0.
 * @param agent the service the command acts on
 * @param step what the command was doing
 * @param args the launchctl arguments
 */
export function launchctlMust(agent: LaunchdAgent, step: LaunchdStep, args: string[]): void {
  const result = agent.deps.run("launchctl", args);
  if (result.status !== 0) throw launchdRefusal(agent, failureOf(step, args, result));
}

/** What launchctl said to a command that failed, without the advice to run as root, or its exit status when it said nothing.
 * @param step the step the command was part of
 * @param args the arguments the command ran with
 * @param result what the command returned
 */
function failureOf(step: LaunchdStep, args: string[], result: RunResult): LaunchdFailure {
  const said = (result.stderr || result.stdout).replace(ROOT_ADVICE, "").trim();
  return { step, command: `launchctl ${args.join(" ")} failed`, said: said || `exit ${result.status}` };
}

/** The refusal for a failed launchctl step: which service, what launchctl said, and the one line that fixes it by hand. Never "re-run as root". PURE.
 * @param agent the service: its name, its unit and the machine
 * @param agent.name the service's name, such as `herdr`
 * @param agent.unit the unit the service runs under
 * @param agent.deps the machine
 * @param failure the launchctl command that failed
 * @param failure.step the step that failed
 * @param failure.command the launchctl command line that failed
 * @param failure.said what launchctl said about it
 */
function launchdRefusal({ name, unit, deps }: LaunchdAgent, { step, command, said }: LaunchdFailure): ServiceRefusal {
  const target = launchdTarget(unit, deps);
  const byHand = `launchctl bootout ${target}; launchctl bootstrap gui/${deps.uid} ${unit.path}`;
  const fix = {
    enable: `launchctl enable ${target}`,
    disable: `launchctl disable ${target}`,
    stop: `launchctl bootout ${target}`,
    restart: byHand,
    register: byHand,
  }[step];
  return new ServiceRefusal(`the ${name} service (${unit.id}) ${LAUNCHD_PROBLEM[step]}: ${command}: ${said.replace(/\.$/, "")}. To fix it by hand, run: ${fix}`);
}

/**
 * Load the plist just written for a job that is running (an interval job: loaded), since a loaded job keeps the plist it was loaded with (A11-266): booted out, waited for, and bootstrapped. A job that is not loaded is left as it is,
 * for `atomaut start`, and herdr is never booted out, because that ends every worker's pane. REFUSES, as `bootoutAndWait` and `bootstrap` do, when launchctl does.
 * `serviceState` counts an interval job as running while it is loaded, and a daemon only while it runs, so a daemon left loaded after it exited is not started here.
 * @param name the service
 * @param unit the unit, whose plist was just written
 * @param deps the machine
 * @returns whether the job was loaded again
 */
export function reloadRewrittenLaunchd(name: ServiceName, unit: Unit, deps: ServiceDeps): boolean {
  const agent = { name, unit, deps };
  if (name === "herdr" || serviceState(name, deps) !== "running") return false;
  bootoutAndWait(agent);
  bootstrap(agent);
  return true;
}

/** Boots the label out and waits until launchd no longer lists it, because a bootstrap sent while it is listed fails with `Bootstrap failed: 5`. REFUSES a label still listed after the wait.
 * @param agent the service, its unit and the machine
 */
function bootoutAndWait(agent: LaunchdAgent): void {
  const { unit, deps } = agent;
  const target = launchdTarget(unit, deps);
  const args = ["bootout", target];
  const booted = deps.run("launchctl", args);
  if (booted.status !== 0 && !LABEL_NOT_LOADED.includes(booted.status)) throw launchdRefusal(agent, failureOf("register", args, booted));
  const pause = deps.pause ?? sleepSync;
  for (let waited = 0; isLoaded(agent); waited += BOOTOUT_POLL_MS) {
    if (waited >= BOOTOUT_WAIT_MS) throw launchdRefusal(agent, { step: "register", command: `launchctl bootout ${target} did not finish`, said: `the service is still loaded after ${BOOTOUT_WAIT_SECONDS} s` });
    pause(BOOTOUT_POLL_MS);
  }
}

/**
 * The old-named job is booted out. A bootout the manager answers with "not loaded" is the job that was never running, and goes on; any other
 * refusal is said.
 * @param label the old job's label
 * @param deps the machine
 */
export function bootOutOldJob(label: string, deps: ServiceDeps): void {
  const target = `gui/${deps.uid}/${label}`;
  const booted = deps.run("launchctl", ["bootout", target]);
  if (booted.status !== 0 && !LABEL_NOT_LOADED.includes(booted.status)) {
    throw new ServiceRefusal(`launchctl bootout ${target} failed: ${(booted.stderr || booted.stdout).trim() || `exit ${booted.status}`}`);
  }
}

/**
 * Whether the launchd job `label` is the auto-update job this process runs in, under its old name or its new one. Booting it out would kill this
 * process. No other job is asked about: a job's children inherit the name, so a shell in a herdr pane has it too.
 * @param label the job's label
 * @param deps the machine, whose `env` holds the name launchd gives a job
 */
export const isOwnUpdaterJob = (label: string, deps: ServiceDeps): boolean => label.endsWith(`.${UPDATER}`) && deps.env.XPC_SERVICE_NAME === label;

/**
 * Leaves the job this process runs in as it is until it ends, and keeps it from loading at the next login.
 * @param label the job's label
 * @param deps the machine
 * @param warn where it is said
 */
export function keepOwnJob(label: string, deps: ServiceDeps, warn: (line: string) => void): void {
  deps.run("launchctl", ["disable", `gui/${deps.uid}/${label}`]);
  warn(`atomaut update: ${label} is the job running this update, so it was not unloaded; the next update removes it`);
}

/** Registers the `agent`'s plist, just written over the `previous` text, with launchd and loads it. The auto-update job this process runs in is not loaded again, because that ends the process. */
export function installLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { unit, deps } = agent;
  mkdirSync(dirname(unit.log as string), { recursive: true, mode: 0o700 });
  launchctlMust(agent, "enable", ["enable", launchdTarget(unit, deps)]);
  if (!(isOwnUpdaterJob(unit.id, deps) && isLoaded(agent))) loadLaunchd(agent, previous);
}

/**
 * Loads the agent's plist into the user's launchd domain, whatever is there already (A11-224): `launchctl bootstrap` refuses a label that is loaded. A label not loaded is bootstrapped. A loaded
 * one is booted out, waited for, and bootstrapped when its plist differs from the `previous` text on disk (a loaded agent keeps the plist it was loaded with; a plist that was not there is
 * different), and kickstarted with `-k` when it does not. herdr is the exception: it is only kickstarted without `-k`, because a restart ends every worker's pane.
 * A herdr job that exited is started again, since a `server stop` is a successful exit that `KeepAlive` leaves alone.
 * @param agent the service, its unit and the machine
 * @param previous the plist's text on disk before it was written, or null when there was none
 */
export function loadLaunchd(agent: LaunchdAgent, previous: string | null): void {
  const { name, unit, deps } = agent;
  const target = launchdTarget(unit, deps);
  if (isLoaded(agent)) {
    if (name === "herdr") launchctlMust(agent, "restart", ["kickstart", target]);
    else if (previous === unit.text) launchctlMust(agent, "restart", ["kickstart", "-k", target]);
    else {
      bootoutAndWait(agent);
      bootstrap(agent);
    }
  } else bootstrap(agent);
}

/** Boots the `agent` out when it is loaded, and disables it so a login does not load it. */
export function stopLaunchd(agent: LaunchdAgent): void {
  const target = launchdTarget(agent.unit, agent.deps);
  if (isLoaded(agent)) launchctlMust(agent, "stop", ["bootout", target]);
  launchctlMust(agent, "disable", ["disable", target]);
}
