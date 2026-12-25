import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS } from "../../commands.ts";
import { unitFor, type ServiceDeps as ServiceDependencies, type ServiceName } from "../service.ts";
import { unitEnvironment } from "./unit-environment.ts";

const NASTY_PATH = String.raw`/opt/a&b:/opt/<c>:/opt/"d":/opt/100%:/opt/$HOME:/opt/back\slash:/opt/with space:/usr/bin`;
const NASTY_GH = "/home/a b/&gh<\"%$\\";

const dependenciesFor = (platform: "darwin" | "linux", files = new Map<string, string>()): ServiceDependencies => ({
  platform, env: { PATH: NASTY_PATH, GH_CONFIG_DIR: NASTY_GH }, home: "/home/alice", uid: 501, node: "/opt/node/bin/node", toolRoot: "/tool/current", commands: COMMANDS, user: "alice",
  exists: (path) => files.has(path) || path === "/opt/bin/herdr", read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
  run: () => ({ status: 0, stdout: "", stderr: "" }), pause: () => undefined,
});

/**
 * Registers `name`'s unit text as `unitFor` writes it.
 * @param platform darwin or linux
 * @param name the service
 */
function written(platform: "darwin" | "linux", name: ServiceName) {
  const files = new Map<string, string>();
  const dependencies = dependenciesFor(platform, files);
  const unit = unitFor(name, dependencies);
  files.set(unit.path, unit.text);
  if (unit.companion !== null) files.set(unit.companion.path, unit.companion.text);
  return { unit, read: dependencies.read };
}

for (const [platform, name] of [["darwin", "instance"], ["darwin", "auto-update"], ["linux", "instance"], ["linux", "ui"], ["linux", "auto-update"], ["linux", "watchdog"]] as const) {
  test(String.raw`HEY-179: unitEnvironment reads back the PATH and GH_CONFIG_DIR unitFor wrote for ${name} on ${platform}, with & < " % $ \ and a space`, () => {
    const { unit, read } = written(platform, name);
    const environment = unitEnvironment(unit, read);
    assert.equal(environment?.PATH, NASTY_PATH);
    assert.equal(environment?.GH_CONFIG_DIR, NASTY_GH);
  });
}

test("HEY-179: unitEnvironment reads a systemd timer's environment from its oneshot service, which the timer file has none of", () => {
  const { unit, read } = written("linux", "auto-update");
  assert.equal(unit.interval, true);
  assert.doesNotMatch(unit.text, /Environment=/);
  assert.notEqual(unitEnvironment(unit, read), null);
});

test("HEY-179: unitEnvironment is null for a unit that is not on disk, and {} for one that sets no environment", () => {
  const { unit } = written("linux", "instance");
  assert.equal(unitEnvironment(unit, () => null), null);
  assert.deepEqual(unitEnvironment(unit, () => "[Service]\nExecStart=/bin/true\n"), {});
  const mac = written("darwin", "ui").unit;
  assert.deepEqual(unitEnvironment(mac, () => "<plist><dict><key>Label</key><string>x</string></dict></plist>"), {});
});

test("HEY-179: an XML entity is read once, so a value that holds the text &lt; is not read as <", () => {
  const mac = written("darwin", "ui").unit;
  const plist = "<key>EnvironmentVariables</key>\n<dict>\n<key>PATH</key>\n<string>/a&amp;lt;b</string>\n</dict>";
  assert.equal(unitEnvironment(mac, () => plist)?.PATH, "/a&lt;b");
});
