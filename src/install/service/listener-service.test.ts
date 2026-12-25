// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `launchctl` and `systemctl` are recording stand-ins, and every plist is written into a temporary HOME; no microphone and no launchd are reached
/** HEY-71: the `listener` service. `atomaut start listener` writes a launchd user agent that runs `messaging:listen` from a stable node path, restarts a crash, and does not restart a refusal. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stableNode } from "./listener-service.ts";
import { onboardServices } from "../onboard.ts";
import { main, SERVICE_NAMES, ServiceRefusal, serviceName, startService, stopService, TOOL_SERVICES, unitFor, type RunResult, type ServiceDependencies } from "../service.ts";

const CELLAR_NODE = "/opt/homebrew/Cellar/node/25.1.0/bin/node";
const STABLE_NODE = "/opt/homebrew/opt/node/bin/node";

const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });

/** A Mac (`platform`) whose `node` is in Homebrew's Cellar, with `existing` files on disk besides the host file and `commands` in its command table. */
function mac({ node = CELLAR_NODE, existing = [STABLE_NODE], platform = "darwin" as NodeJS.Platform, commands = COMMANDS as Readonly<Record<string, string>> } = {}) {
  const home = temporaryDirectory("listener-");
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { herdrSession: "work" } })], ...existing.map((path): [string, string] => [path, ""])]);
  const calls: string[] = [];
  let isLoaded = false;
  const launchctl = (arguments_: string[]): RunResult => {
    if (arguments_[0] === "bootstrap") isLoaded = true;
    else if (arguments_[0] === "bootout") isLoaded = false;
    return !isLoaded && arguments_[0] === "print" ? { status: 113, stdout: "", stderr: "" } : done();
  };
  const services: ServiceDependencies = {
    platform, env: { PATH: "/opt/homebrew/bin:/usr/bin", GH_CONFIG_DIR: "/gh" }, home, uid: 501, node, toolRoot: join(home, ".atomaut", "tool", "current"), commands, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, arguments_) => { calls.push([file, ...arguments_].join(" ")); return launchctl(arguments_); },
  };
  return { services, files, calls, home };
}

/** The strings of the `ProgramArguments` array of `plist`, in order. */
function arrayOf(plist: string): string[] {
  const body = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1] ?? "";
  return body.matchAll(/<string>(.*?)<\/string>/g).map(([, value]) => value).toArray();
}

/** The key and value of each entry of the `EnvironmentVariables` dictionary of `plist`. */
function environmentOf(plist: string): Record<string, string> {
  const body = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(plist)?.[1] ?? "";
  return Object.fromEntries(body.matchAll(/<key>(.*?)<\/key>\s*<string>(.*?)<\/string>/g).map(([, key, value]) => [key, value]));
}

test("the plist runs node itself, at Homebrew's stable path, on messaging:listen: nothing stands between launchd and node", () => {
  const { services, home } = mac();
  const unit = unitFor("listener", services);
  assert.equal(unit.manager, "launchd");
  assert.equal(unit.id, "io.github.atomaut.listener");
  assert.equal(unit.path, join(home, "Library", "LaunchAgents", "io.github.atomaut.listener.plist"));
  assert.deepEqual(arrayOf(unit.text), [STABLE_NODE, join(home, ".atomaut", "tool", "current", "src", "bin.ts"), "messaging:listen"]);
});

test("a node that is not in the Cellar, or whose stable path is missing, keeps its own path", () => {
  const nvmText = unitFor("listener", mac({ node: "/Users/a/.nvm/versions/node/v24.1.0/bin/node" }).services).text;
  assert.deepEqual(arrayOf(nvmText)[0], "/Users/a/.nvm/versions/node/v24.1.0/bin/node");
  const noStableText = unitFor("listener", mac({ existing: [] }).services).text;
  assert.deepEqual(arrayOf(noStableText)[0], CELLAR_NODE, "a stable path that does not exist is not run");
});

/**
 * Whether a path is in the Homebrew or nvm tree the stand-in machine has: the node formulae live under `/opt/node`.
 * @param path the path asked about
 */
const isPresent = (path: string) => path.includes("/opt/node");

test("stableNode: a Cellar node, a versioned formula, nvm, and a Cellar node with no opt link", () => {
  assert.equal(stableNode("/opt/homebrew/Cellar/node/25.1.0/bin/node", isPresent), "/opt/homebrew/opt/node/bin/node");
  assert.equal(stableNode("/usr/local/Cellar/node@22/22.11.0/bin/node", (path) => path === "/usr/local/opt/node@22/bin/node"), "/usr/local/opt/node@22/bin/node", "an Intel prefix and a versioned formula");
  assert.equal(stableNode("/Users/a/.nvm/versions/node/v24.1.0/bin/node", isPresent), "/Users/a/.nvm/versions/node/v24.1.0/bin/node");
  assert.equal(stableNode("/opt/homebrew/opt/node/bin/node", isPresent), "/opt/homebrew/opt/node/bin/node", "the stable path is its own");
  assert.equal(stableNode("/opt/homebrew/Cellar/node/25.1.0/bin/node", () => false), "/opt/homebrew/Cellar/node/25.1.0/bin/node");
  assert.equal(stableNode("/opt/homebrew/Cellar/python/3.13/bin/node", () => true), "/opt/homebrew/Cellar/python/3.13/bin/node", "only the node formulae");
});

test("a crash is restarted after ten seconds, and a clean exit is not: KeepAlive SuccessfulExit is false", () => {
  const { text } = unitFor("listener", mac().services);
  assert.match(text, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(text, /<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key>\s*<false\/>\s*<\/dict>/);
  assert.match(text, /<key>ThrottleInterval<\/key>\s*<integer>10<\/integer>/);
  assert.doesNotMatch(text, /StartInterval/, "it runs all the time and not on a timer");
});

test("a refusal exits 0 under the plist's variable, which is how launchd is told not to restart it", () => {
  const listenerText = unitFor("listener", mac().services).text;
  assert.equal(environmentOf(listenerText).ATOMAUT_REFUSED_EXIT, "0");
  const instanceText = unitFor("instance", mac().services).text;
  assert.equal(environmentOf(instanceText).ATOMAUT_REFUSED_EXIT, "0", "the board's own daemons carry it too (HEY-123)");
});

test("the environment is the host file, the home, the gh account and PATH, and the refusal variable: no secret", () => {
  const environment = environmentOf(unitFor("listener", mac().services).text);
  assert.deepEqual(Object.keys(environment).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["ATOMAUT_HOME", "ATOMAUT_HOST", "ATOMAUT_REFUSED_EXIT", "GH_CONFIG_DIR", "PATH"]);
  for (const [key, value] of Object.entries(environment)) {
    assert.doesNotMatch(`${key}=${value}`, /token|secret|password|ghp_|github_pat_|sk-|xox[bp]-|\d{6,}:[\w-]{20,}/i, `${key} looks like a secret`);
  }
});

test("it is refused on Linux, where the chairman-listen host unit is the listener, and without messaging:listen in the command table", () => {
  assert.throws(() => unitFor("listener", mac({ platform: "linux" }).services), (error: Error) => error instanceof ServiceRefusal
    && error.message === "the listener service runs on macOS; on Linux the chairman-listen host unit runs `messaging:listen`");
  const without = Object.fromEntries(Object.entries(COMMANDS).filter(([command]) => command !== "messaging:listen"));
  assert.throws(() => unitFor("listener", mac({ commands: without }).services), (error: Error) => error instanceof ServiceRefusal && /runs `atomaut messaging:listen`, which this version of atomaut does not have/.test(error.message));
});

for (const action of ["start", "stop", "status"]) {
  test(`on Linux, \`atomaut ${action} listener\` refuses, as the services guide says`, async () => {
    const errors: string[] = [];
    const code = await main([action, "listener"], mac({ platform: "linux" }).services, { out: { log: () => {}, error: (line: string) => { errors.push(line); } } });
    assert.equal(code, 2);
    assert.match(errors.join("\n"), /the listener service runs on macOS/);
  });
}

test("update restarts it with the other services that run the tool's code, and onboard does not start it", () => {
  assert.ok(TOOL_SERVICES.includes("listener"));
  assert.ok((SERVICE_NAMES as readonly string[]).includes("listener"));
  assert.equal(serviceName("listener"), "listener");
  for (const options of [{ terminal: true, autoUpdate: true }, { terminal: false, autoUpdate: false }]) assert.equal(onboardServices(options).includes("listener"), false);
});

test("start listener writes the plist, enables it and loads it; stop listener boots it out and disables it, so it does not return at login", async () => {
  const { services, files, calls } = mac();
  const unit = unitFor("listener", services);
  await startService("listener", services);
  assert.equal(files.get(unit.path), unit.text);
  const target = "gui/501/io.github.atomaut.listener";
  assert.ok(calls.includes(`launchctl enable ${target}`), calls.join("\n"));
  assert.ok(calls.includes(`launchctl bootstrap gui/501 ${unit.path}`), calls.join("\n"));
  calls.length = 0;
  await stopService("listener", services);
  assert.ok(calls.includes(`launchctl bootout ${target}`) && calls.includes(`launchctl disable ${target}`), calls.join("\n"));
});
