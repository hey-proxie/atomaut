// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every file is in a temporary HOME, and the programs started print a path, a port or a variable
/** HEY-383: with no `ATOMAUT_HOST`, `state:path` and `ticket:*` answer from the host file the `host:install` services use, however they are started. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { programEnvironment } from "../../bin-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { boardKey, boardKeyPath } from "../../ticket-mode/remote-access/board-key.ts";
import { TOOL_ROOT } from "../paths.ts";
import { launcherText } from "../shell-command/launcher.ts";
import type { LauncherSite, LeftoverChoice, RunAtomaut, TestHostSettings } from "./host-file.e2e.types.ts";

const RUN_LIMIT_MS = 60_000;
const UNIT_PORT = 4999;
const LEFTOVER_PORT = 4998;

const WAYS: Readonly<Record<string, RunAtomaut>> = {
  "bin.ts": (home, arguments_) => shell(home, ["-c", 'exec node "$@"', "sh", join(TOOL_ROOT, "src", "bin.ts"), ...arguments_]),
  "the launcher": (home, arguments_) => shell(home, [launcher(home, TOOL_ROOT), ...arguments_]),
};

for (const [way, atomaut] of Object.entries(WAYS)) {
  for (const leftover of [false, true]) {
    const beside = leftover ? "with a leftover host.json" : "with no host.json";
    test(`HEY-383: through ${way}, ${beside}, state:path and ticket:remote-info read the unit's host file`, () => assertUnitsHostFileRead(atomaut, { leftover }));
  }
}

test("HEY-383: the launcher exports <home>/host.json for every command but the ones programEnv resolves a host file for", () => {
  const home = temporaryDirectory("host-file-launcher-");
  const current = join(home, "current");
  write(join(current, "src", "bin.ts"), 'process.stdout.write(process.env.ATOMAUT_HOST ?? "unset");\n');
  write(join(home, ".atomaut", "host.json"), "{}");
  const path = launcher(home, current);
  const exported = join(home, ".atomaut", "host.json");
  const expected = { "ticket:remote-info": "unset", "state:path": "unset", "host:check": exported, update: exported, "": exported };
  for (const [name, value] of Object.entries(expected)) assertHostFileExported({ home, path }, name, value);
});

/** `atomaut`, run on a home with or without a `leftover` host.json, prints the unit's state folder and port. */
function assertUnitsHostFileRead(atomaut: RunAtomaut, { leftover }: LeftoverChoice): void {
  const home = installedHome({ leftover });
  assert.equal(atomaut(home, ["state:path", "lab-jobs"]), join(home, "unit-state", "lab-jobs"));
  assert.equal(JSON.parse(atomaut(home, ["ticket:remote-info"])).port, UNIT_PORT);
}

/** A home where only a `host:install` unit names the project's host file, beside the `<home>/.atomaut/host.json` of an earlier setup when `leftover`. */
function installedHome({ leftover }: LeftoverChoice) {
  const home = temporaryDirectory("host-file-units-");
  const project = join(home, "project", ".agent-org", "host.json");
  writeHostFile(project, { stateDir: join(home, "unit-state"), port: UNIT_PORT });
  write(join(home, ".config", "systemd", "user", "acme-work-tick.service"), `[Service]\nEnvironment=ATOMAUT_HOST=${project}\n`);
  if (leftover) writeHostFile(join(home, ".atomaut", "host.json"), { stateDir: join(home, "leftover-state"), port: LEFTOVER_PORT });
  return home;
}

/** A host file at `path` that declares its own state folder, `stateDir`, and board `port`, with the key `ticket:remote-info` prints. */
function writeHostFile(path: string, { stateDir, port }: TestHostSettings): void {
  const laid = withoutStateDirectory(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8"));
  write(path, JSON.stringify({ ...laid, clones: { a: dirname(stateDir) }, stateDir, tickets: { port } }));
  boardKey(boardKeyPath(stateDir));
}

/** The launcher at `path`, run under `home` with the command `name`, leaves the variable as `value`, and `programEnv` resolves a host file for `name` exactly when that is unset. */
function assertHostFileExported({ home, path }: LauncherSite, name: string, value: string): void {
  assert.equal(shell(home, [path, ...(name === "" ? [] : [name])]), value, name);
  const resolved = programEnvironment(name, {}, { hostFile: () => "/resolved.json" }).ATOMAUT_HOST;
  assert.equal(resolved === "/resolved.json", value === "unset", `programEnv on ${name}`);
}

/** The launcher of an install whose `current` is `current`, as a file under `home`. */
function launcher(home: string, current: string): string {
  const path = join(home, "bin", "atomaut");
  write(path, launcherText({ agentOrgHome: join(home, ".atomaut"), current }));
  return path;
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/**
 * `/bin/sh` with `arguments_`, as a shell that names no host file runs it: `home` as HOME, and a PATH that finds this `node`.
 * @param home the home the shell runs under
 * @param arguments_ the arguments to `/bin/sh`
 */
function shell(home: string, arguments_: string[]): string {
  const environment = { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
  const { status, stdout, stderr } = spawnSync("/bin/sh", arguments_, { cwd: home, env: environment, encoding: "utf8", timeout: RUN_LIMIT_MS });
  assert.equal(status, 0, stderr);
  return stdout.trim();
}
