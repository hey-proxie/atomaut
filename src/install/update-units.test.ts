// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every host file and service is a stand-in or in a temporary folder, and nothing asks GitHub or which gh account acts
import { test } from "node:test";
import { join, dirname } from "node:path";
import { COMMANDS } from "../commands.ts";
import { REFUSED_EXIT_ENV } from "./refused-exit.ts";
import { unitFor } from "./service.ts";
import type { RunResult, ServiceDependencies } from "./service.ts";
import { currentLink } from "./tool-copy/tool-versions.ts";
import { main, migrateThroughCurrent } from "./update-units-program.ts";
import type { RanProgram, ThroughCase } from "./update-units.types.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { installedHome } from "./tool-copy/host-tool.test.support.ts";
import assert from "node:assert/strict";

const TOOL = "/home/alice/.agent-org/tool";
const OLD_ROOT = join(TOOL, "versions", "v1.0.0");
const PROGRAM = join(currentLink(TOOL), "src", "install", "update-units.ts");
const ok = (stdout = "", stderr = ""): RunResult => ({ status: 0, stdout, stderr });

/**
 * `migrateThroughCurrent` over a stand-in runner that answers `result`, and a `current` that has the program or not.
 * @param result what the program's run answers
 * @param options the seams
 * @param options.hasProgram whether `current` has the program
 */
function through(result: RunResult, options: ThroughCase = {}) {
  const { hasProgram = true } = options;
  const ran: RanProgram[] = [];
  const warned: string[] = [];
  let inProcessCalls = 0;
  const lines = migrateThroughCurrent({
    tool: TOOL, oldRoot: OLD_ROOT, inProcess: () => { inProcessCalls += 1; return ["in-process line"]; }, node: "/opt/node", env: { ATOMAUT_HOST: "/h/host.json" },
    run: (file, arguments_, environment) => { ran.push({ file, args: arguments_, env: environment }); return result; }, exists: (path) => hasProgram && path === PROGRAM, warn: (line) => { warned.push(line); },
  });
  return { lines, ran, warned, inProcessCalls: () => inProcessCalls };
}

test("HEY-179: the update that moves current runs current's unit migration", () => {
  const { lines, ran, inProcessCalls } = through(ok("rewrote io.github.atomaut.instance to run through x\nloaded io.github.atomaut.instance again from its new plist\n"));
  assert.deepEqual(ran.map(({ file, args }) => [file, ...args]), [["/opt/node", PROGRAM, "--from", OLD_ROOT]]);
  assert.equal(ran[0]?.env?.ATOMAUT_HOST, "/h/host.json");
  assert.deepEqual(lines, ["rewrote io.github.atomaut.instance to run through x", "loaded io.github.atomaut.instance again from its new plist"]);
  assert.equal(inProcessCalls(), 0);
});

test("HEY-179: the warnings of a unit migration that succeeded are still said", () => {
  const { lines, warned } = through(ok("rewrote x\n", "atomaut update: io.github.atomaut.auto-update is the job running this update\n"));
  assert.deepEqual(lines, ["rewrote x"]);
  assert.deepEqual(warned, ["atomaut update: io.github.atomaut.auto-update is the job running this update"]);
});

test("HEY-179: a current older than this change migrates in-process", () => {
  const { lines, ran, inProcessCalls } = through(ok(), { hasProgram: false });
  assert.deepEqual(lines, ["in-process line"]);
  assert.equal(inProcessCalls(), 1);
  assert.deepEqual(ran, []);
});

test("HEY-179: a unit migration that fails is said and the older code writes nothing", () => {
  const failed = through({ status: 1, stdout: "", stderr: "boom\n" });
  assert.deepEqual(failed.lines, []);
  assert.equal(failed.inProcessCalls(), 0);
  assert.match(failed.warned[0] ?? "", /were not rewritten \(it exited 1\)/);
  assert.equal(failed.warned[1], "boom");
  const unstarted = through({ status: null, stdout: "", stderr: "spawn ENOENT" });
  assert.match(unstarted.warned[0] ?? "", /it could not start/);
  assert.equal(unstarted.inProcessCalls(), 0);
});

/**
 * A machine whose `instance` unit lacks the new release's variable, as one registered before it does.
 * @param platform darwin or linux
 * @param machine where the person's home and host file are, for a case that writes one
 * @param machine.home the person's home
 * @param machine.hostPath the host file
 * @param machine.env the update's environment
 * @param machine.tool the tool's install folder
 */
function stale(platform: "darwin" | "linux", { home = "/home/alice", hostPath = join(home, ".agent-org", "host.json"), env: environment = {}, tool = TOOL } = {}) {
  const files = new Map<string, string>([["/opt/bin/herdr", ""], [join(home, ".agent-org", "host.json"), "{}"]]);
  const calls: string[] = [];
  const loaded = new Set<string>(["io.github.atomaut.instance"]);
  const services: ServiceDependencies = {
    platform, env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: currentLink(TOOL), commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, arguments_): RunResult => {
      calls.push([file, ...arguments_].join(" "));
      if (file === "launchctl" && arguments_[0] === "bootout") loaded.delete(arguments_[1]?.split("/", 3)[2] ?? "");
      if (file === "launchctl" && arguments_[0] === "bootstrap") loaded.add("io.github.atomaut.instance");
      if (file === "launchctl" && arguments_[0] === "print") return loaded.has(arguments_[1]?.split("/", 3)[2] ?? "") ? ok("state = running\n") : { status: 113, stdout: "", stderr: "Could not find service" };
      return ok();
    },
    pause: () => undefined,
  };
  const unit = unitFor("instance", services);
  files.set(unit.path, unit.text.replace(REFUSED_EXIT_ENV, "ATOMAUT_OLD_RELEASE").replace("EnvironmentFile=-%h/.config/agent-org/claude.env\n", ""));
  const out: string[] = [];
  const error: string[] = [];
  const code = () => main(["--from", OLD_ROOT], {
    out: { log: (line: string) => { out.push(line); }, error: (line: string) => { error.push(line); } },
    overrides: { tool, home, env: environment, services, hostPath, binDir: join(home, ".local", "bin") },
  });
  return { unit, files, calls, out, err: error, code };
}

test("HEY-179: the program rewrites an instance plist that lacks the release's variable, loads it again, and says so (launchd)", async () => {
  const mac = stale("darwin");
  assert.equal(await mac.code(), 0);
  assert.ok(mac.files.get(mac.unit.path)?.includes(REFUSED_EXIT_ENV));
  assert.ok(mac.calls.some((call) => call.startsWith("launchctl bootout") && call.endsWith("io.github.atomaut.instance")));
  assert.ok(mac.calls.some((call) => call.startsWith("launchctl bootstrap") && call.endsWith("io.github.atomaut.instance.plist")));
  assert.ok(mac.out.includes("loaded io.github.atomaut.instance again from its new plist"));
});

test("HEY-179: the program rewrites a systemd unit that lacks the release's line and reloads the manager (systemd)", async () => {
  const box = stale("linux");
  assert.equal(await box.code(), 0);
  assert.ok(box.files.get(box.unit.path)?.includes("EnvironmentFile=-%h/.config/agent-org/claude.env"));
  assert.ok(box.calls.includes("systemctl --user daemon-reload"));
  assert.match(box.out.join("\n"), /rewrote .*atomaut-instance.service/);
});

test("HEY-179: the program exits 1 with the reason on stderr when it is not told where the update came from", async () => {
  const error: string[] = [];
  assert.equal(await main([], { out: { log: () => undefined, error: (line: string) => { error.push(line); } } }), 1);
  assert.match(error[0] ?? "", /--from/);
});

test("HEY-364: a warning of the unit migration reaches warn as the line alone, so that the journal holds it once", () => {
  const said: unknown[][] = [];
  const line = "atomaut update: /h/.local/state/agent-org and /h/.local/state/atomaut are both there, so the state directory was not moved level=info";
  migrateThroughCurrent({ tool: TOOL, oldRoot: OLD_ROOT, inProcess: () => [], node: "/opt/node", env: {}, run: () => ok("", `${line}\nboom\n`), exists: () => true, warn: (...arguments_: unknown[]) => { said.push(arguments_); } });
  assert.deepEqual(said, [[line], ["boom"]]);
});

test("HEY-399: the program runs the host file's migrations after the units, at the path the home move left", async () => {
  const home = temporaryDirectory("update-format-");
  const hostPath = join(home, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { app: "/r/app" }, stateDir: join(home, "state") }));
  const box = stale("linux", { home, hostPath, env: { HOME: home, ATOMAUT_HOST: hostPath, ATOMAUT_TICKET_HOST: hostPath } });
  assert.equal(await box.code(), 0);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).formatVersion, 3);
  assert.match(box.out.at(-1) ?? "", /moved .*host\.json to format 3/);
});

test("HEY-400: an update moves an old checkout's `tool` to the installed link", async () => {
  const { home, checkout, link } = installedHome();
  const hostPath = join(home, "host.json");
  writeFileSync(hostPath, JSON.stringify({ tool: checkout, stateDir: join(home, "state"), tickets: { max: 1 }, clones: { app: "/r/app" } }));
  const box = stale("linux", { home, hostPath, tool: dirname(link), env: { HOME: home, ATOMAUT_HOST: hostPath, ATOMAUT_TICKET_HOST: hostPath } });
  assert.equal(await box.code(), 0, box.err.join("\n"));
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tool, link);
});
