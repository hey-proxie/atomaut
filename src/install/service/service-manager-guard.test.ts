// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the machine is in memory and the spawn is a recorder, so no program starts and nothing reaches `gh`
/**
 * HEY-373: IN A TEST RUN, NO SERVICE ACTION PASSES A SHIPPED UNIT OR LABEL TO THE SERVICE MANAGER. Every action is run on both platforms twice: with no marker of a test run, where the recorder must receive
 * a shipped name (so the action reaches the manager and the other assertion can fail), and with one, where it must receive none.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { refuseServiceManager } from "../../plugins/service-manager-under-tests.ts";
import { RUN_ROOT_ENV } from "../../test-host/private-tmp.ts";
import { oldUnitNames, registerService, reloadService, restartService, SERVICE_NAMES, startService, stopService, unitFor, type ServiceDeps as ServiceDependencies, type ServiceName } from "../service.ts";
import { runGuarded } from "./command-runs.ts";
import { withTerminal } from "./service-rig-fixture.ts";
import type { ActionCase, ActionMachine, ServiceAction } from "./service-manager-guard.types.ts";

/** No marker: what a person's machine gives. `/nowhere` holds no stand-in. */
const NO_MARKER = { PATH: "/nowhere" };
const MARKED = { ...NO_MARKER, [RUN_ROOT_ENV]: "/nowhere/run-1" };
/** `launchctl print` of a label that is not loaded. */
const NOT_LOADED = 113;
const PLATFORMS = ["darwin", "linux"] as const;

const ACTIONS: Readonly<Record<string, ServiceAction>> = {
  start: { accepts: () => true, run: startService },
  stop: { accepts: () => true, run: stopService },
  restart: { accepts: () => true, run: restartService },
  reload: { accepts: () => true, run: reloadService },
  install: { accepts: (name) => name !== "ui" && name !== "terminal", run: (name, dependencies) => registerService(name as Exclude<ServiceName, "ui" | "terminal">, dependencies) },
};

/** Every action on every service it accepts, on every platform that runs the service. */
const CASES = PLATFORMS.flatMap((platform) => Object.entries(ACTIONS).flatMap(([verb, action]) =>
  SERVICE_NAMES.filter((name) => action.accepts(name) && !(platform === "linux" && name === "listener")).map((name): ActionCase => ({ verb, platform, name }))));

/** Asserts the case of `verb` on the `name` of a `platform` machine both ways: with no marker the action reaches the manager under a shipped name, with one it does not. */
async function assertKeptFromTheManager({ verb, platform, name }: ActionCase): Promise<void> {
  const label = `${platform} ${verb} ${name}`;
  const names = shippedNames(platform);
  const free = await callsOf(ACTIONS[verb], { platform, name, env: NO_MARKER });
  assert.ok(naming(free.calls, names).length > 0, `${label}: with no marker the manager is given a shipped name (${free.refusal ?? "no refusal"})`);
  const marked = await callsOf(ACTIONS[verb], { platform, name, env: MARKED });
  assert.deepEqual(naming(marked.calls, names), [], label);
  assert.deepEqual(changing(marked.calls), [], label);
}

/** The calls `action` makes on the `name` of a `platform` machine with `env`, and what it refused with, or null. */
async function callsOf(action: ServiceAction, { platform, name, env }: ActionMachine) {
  const { deps, calls } = machine(platform, name, env);
  try {
    await action.run(name, deps);
    return { calls, refusal: null };
  } catch (error) {
    return { calls, refusal: (error as Error).message };
  }
}

/** A registered `name` on a `platform` machine that still has its old-named unit and both services' programs, whose manager calls go through the real `runGuarded` with `environment`. */
function machine(platform: NodeJS.Platform, name: ServiceName, environment: NodeJS.ProcessEnv) {
  const calls: string[][] = [];
  const spawn = (file: string, arguments_: readonly string[]) => {
    calls.push([file, ...arguments_]);
    return { pid: 0, output: [], stdout: "", stderr: "", status: arguments_[0] === "print" ? NOT_LOADED : 0, signal: null };
  };
  const made = withTerminal(platform);
  const dependencies: ServiceDependencies = { ...made.deps, pause: () => undefined, run: (file, arguments_) => runGuarded(file, arguments_, { timeoutMs: 1_000, env: environment, spawn }) };
  installPrograms(made.files);
  for (const path of unitPaths(name, dependencies)) made.files.set(path, "");
  return { deps: dependencies, calls };
}

/** Adds to `files` the programs without which `unitFor` refuses a service, so they go in before the unit paths are asked for. */
function installPrograms(files: Map<string, string>): void {
  for (const path of ["/opt/bin/herdr", "/opt/bin/bun"]) files.set(path, "");
}

/** Where the unit of `name` and its old-named one are written, or none for a service the platform of `dependencies` does not run. */
function unitPaths(name: ServiceName, dependencies: ServiceDependencies): string[] {
  const unit = unitOrNull(name, dependencies);
  if (unit === null) return [];
  const old = oldUnitNames(name);
  const oldNames = dependencies.platform === "darwin" ? [`${old.launchd}.plist`] : [old.systemd, old.timer];
  return [unit.path, ...oldNames.map((file) => join(unit.path, "..", file))];
}

function unitOrNull(name: ServiceName, dependencies: ServiceDependencies) {
  try {
    return unitFor(name, dependencies);
  } catch {
    return null;
  }
}

/** Every unit and label name the tool ships or shipped, for `platform`. */
function shippedNames(platform: NodeJS.Platform): string[] {
  const { deps } = machine(platform, "instance", NO_MARKER);
  return SERVICE_NAMES.flatMap((name) => {
    const unit = unitOrNull(name, deps);
    const now = unit === null ? [] : [unit.id, unit.companion === null ? unit.id : basename(unit.companion.path)];
    return [...now, ...Object.values(oldUnitNames(name))];
  });
}

const READS = new Set(["show", "show-environment", "is-active", "is-enabled", "print", "print-disabled"]);
/** Those of `calls` to a service manager that are not reads, such as a `daemon-reload`, which names no unit. */
const changing = (calls: string[][]) => calls.filter(([file, ...arguments_]) => ["launchctl", "systemctl"].includes(file) && !READS.has(arguments_.find((word) => !word.startsWith("-")) ?? ""));

const naming = (calls: string[][], names: readonly string[]) => calls.map((call) => call.join(" ")).filter((call) => names.some((name) => call.includes(name)));

test("HEY-373: in a test run, start, stop, restart, reload and install give the service manager no shipped name, on either platform", async () => {
  for (const given of CASES) await assertKeptFromTheManager(given);
});

test("HEY-373: the listener is refused on linux by the tool itself, and no manager is asked", async () => {
  for (const verb of Object.keys(ACTIONS)) await assertListenerRefusedOnLinux(verb);
});

/** Asserts `verb` on the listener of a linux machine is the tool's own refusal. */
async function assertListenerRefusedOnLinux(verb: string): Promise<void> {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- a null refusal (none) must read as empty text, which a default parameter does not cover
  const { calls, refusal } = await callsOf(ACTIONS[verb], { platform: "linux", name: "listener", env: NO_MARKER });
  assert.match(refusal ?? "", /the listener service runs on macOS/, verb);
  assert.deepEqual(calls, [], verb);
}

test("HEY-373: the rule knows every name the tool ships or shipped as shipped", () => {
  for (const platform of PLATFORMS) assertShippedNamesKnown(platform);
});

/** Asserts a read that names any of the shipped units of `platform` is refused, as only a shipped name's is. */
function assertShippedNamesKnown(platform: NodeJS.Platform): void {
  for (const unit of shippedNames(platform)) assert.match(refuseServiceManager("systemctl", ["--user", "is-active", unit], MARKED) ?? "it ran", /^refused: /, unit);
}
