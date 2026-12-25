import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { unitFor, type ServiceDeps as ServiceDependencies, type ServiceName } from "../service.ts";
import { migrateInstall } from "./tool-migrate.ts";
import { currentLink } from "./tool-versions.ts";
import type { MachineEnvironments } from "./tool-migrate-environment.types.ts";

const HOME = "/home/alice";
const TOOL = join(HOME, ".atomaut", "tool");
const HOST = join(HOME, ".atomaut", "host.json");
const UNIT_PATH = "/units/bin:/usr/bin";
const UNIT_GH = "/units/gh";
const SHELL_PATH = "/shell/bin:/usr/bin";
const NAMES: readonly ServiceName[] = ["instance", "ui", "auto-update", "watchdog"];

for (const platform of (["darwin", "linux"] as const)) platformCases(platform);

function platformCases(platform: "darwin" | "linux"): void {
  test(`HEY-179: an update run from a shell with another PATH and GH_CONFIG_DIR rewrites no unit and calls no service manager (${platform})`, () => {
    const mac = machine(platform);
    assert.deepEqual(mac.migrate(), []);
    assert.deepEqual(mac.changedFiles(), []);
    assert.deepEqual(mac.calls, []);
  });

  test(`HEY-179: a unit a release changes is rewritten with the unit's own PATH and GH_CONFIG_DIR, not the shell's (${platform})`, () => {
    const mac = machine(platform);
    const path = mac.pathOf("instance");
    mac.files.set(path, (mac.files.get(path) ?? "").replaceAll(/REFUSED_EXIT|WorkingDirectory/g, "STALE"));
    const lines = mac.migrate();
    assert.match(lines.join("\n"), /rewrote .*instance/);
    assert.deepEqual(mac.changedFiles(), [path]);
    const text = mac.files.get(path) ?? "";
    assert.ok(text.includes(UNIT_PATH) && text.includes(UNIT_GH));
    assert.ok(!text.includes(SHELL_PATH) && !text.includes("/shell/gh"));
  });

  test(`HEY-179: a unit that carries no GH_CONFIG_DIR is not given the shell's (${platform})`, () => {
    const mac = machine(platform, { unitEnv: { PATH: UNIT_PATH } });
    assert.deepEqual(mac.migrate(), []);
    assert.deepEqual(mac.changedFiles(), []);
  });

  test(`HEY-179: the host file's GH_CONFIG_DIR still wins over the unit's (${platform})`, () => {
    const mac = machine(platform);
    mac.declareHost({ gh: { workers: "/host" } });
    const lines = mac.migrate();
    assert.match(lines.join("\n"), /rewrote/);
    const text = mac.files.get(mac.pathOf("instance")) ?? "";
    assert.ok(text.includes("/host/gh"));
    assert.ok(!text.includes(UNIT_GH));
  });
}

/**
 * A machine whose units were written for `unitEnv` (as `atomaut start` ran in it) through `current`, and an updater that runs with `updaterEnv`. The host file is `{}`; `declareHost` replaces it after the units were written.
 * @param platform darwin or linux
 * @param environments the two environments
 * @param environments.unitEnv the environment `atomaut start` ran in
 * @param environments.updaterEnv the environment the update runs in
 */
function machine(platform: "darwin" | "linux", environments: MachineEnvironments = {}) {
  const { unitEnv: unitEnvironment = { PATH: UNIT_PATH, GH_CONFIG_DIR: UNIT_GH }, updaterEnv: updaterEnvironment = { PATH: SHELL_PATH, GH_CONFIG_DIR: "/shell/gh" } } = environments;
  const files = new Map<string, string>([["/opt/bin/herdr", ""], [HOST, "{}"]]);
  const calls: string[] = [];
  const base = {
    platform, home: HOME, uid: 501, node: "/opt/node/bin/node", toolRoot: currentLink(TOOL), commands: COMMANDS, user: "alice",
    exists: (path: string) => files.has(path), read: (path: string) => files.get(path) ?? null, write: (path: string, text: string) => { files.set(path, text); },
    run: (file: string, arguments_: string[]) => { calls.push([file, ...arguments_].join(" ")); return { status: 0, stdout: "", stderr: "" }; }, pause: () => undefined,
  };
  const asStarted: ServiceDependencies = { ...base, env: unitEnvironment };
  const units = NAMES.map((name) => unitFor(name, asStarted));
  for (const unit of units) {
    files.set(unit.path, unit.text);
    if (unit.companion !== null) files.set(unit.companion.path, unit.companion.text);
  }
  let written = new Map(files);
  const services: ServiceDependencies = { ...base, env: updaterEnvironment };
  const migrate = () => { written = new Map(files); return migrateInstall({ oldRoot: currentLink(TOOL), tool: TOOL, home: HOME, env: {}, services, hostPath: HOST, binDir: join(HOME, ".local", "bin"), warn: () => undefined }); };
  const pathOf = (name: ServiceName) => unitFor(name, services).path;
  const changedFiles = () => [...files].filter(([path, text]) => written.get(path) !== text).map(([path]) => path);
  const declareHost = (host: unknown) => { files.set(HOST, JSON.stringify(host)); };
  return { migrate, calls, files, changedFiles, pathOf, declareHost };
}

