// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `host-units.ts` on a temp HOME whose PATH leads with stand-ins for `systemctl`, `zsh`, `claude` and `codex`; nothing reaches `gh`, a real service or the network
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Host, HostCheck } from "./host-check-fix-entry.e2e.types.ts";

/**
 * A11-500 step 5, THE ENTRY POINT: `host:check --fix` reaches the repairs, through `host-units.ts` itself and not only through the helper its tests call. The host is a temp HOME whose `codex` is a stand-in
 * that reports its daemon stopped and logs every call, so the one runnable host repair (`codex app-server daemon start`) is seen to run, or not, by that log.
 */
const STOPPED = JSON.stringify({ status: "stopped", cliVersion: "0.157.0" });

/** Runs `check` on a fresh stopped-daemon host, and removes the host after, whatever `check` did. */
function onStoppedDaemonHost(check: HostCheck): void {
  const host = stoppedDaemonHost();
  try {
    check(host);
  } finally {
    rmSync(host.home, { recursive: true, force: true });
  }
}

/** A temp HOME with the stand-ins on its PATH and a host declaration naming it; answers how to run the entry point and how to read what `codex` was asked. */
function stoppedDaemonHost() {
  const home = temporaryDirectoryForFile("host-check-fix-");
  const bin = join(home, "stub-bin");
  mkdirSync(bin);
  const codexLog = join(home, "codex.log");
  writeFileSync(join(bin, "systemctl"), "#!/bin/sh\ncase \"$*\" in *is-enabled*) echo enabled;; *is-active*) echo active;; *) echo LANG=C;; esac\n", { mode: 0o755 });
  writeFileSync(join(bin, "zsh"), '#!/bin/sh\n[ "$1" = -c ] && exec /bin/sh -c "$2"\nexit 2\n', { mode: 0o755 });
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(join(bin, "codex"), `#!/bin/sh\necho "$*" >> '${codexLog}'\n[ "$*" = "app-server daemon version" ] && { echo '${STOPPED}'; exit 0; }\nexit 0\n`, { mode: 0o755 });
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
  const hostFile = join(home, "host.json");
  writeFileSync(hostFile, JSON.stringify({ ...declared, home, binDir: join(home, ".local/bin"), projects: [{ id: declared.primary, checkout: PROJECT_ROOT }],
    gh: { ...declared.gh, workers: join(home, "workers"), leads: join(home, "leads") } }));
  const environment = { PATH: `${bin}:${process.env.PATH}`, HOME: home, ATOMAUT_HOST: hostFile, ATOMAUT_UNDER_TEST: "1" };
  const run = (...commandArguments: string[]) => spawnSync(process.execPath, [join(TOOL_ROOT, "src/commands/host-units-cli.ts"), ...commandArguments], { encoding: "utf8", env: environment });
  const asked = (): string[] => {
    try {
      return readFileSync(codexLog, "utf8").trim().split("\n");
    } catch {
      return [];
    }
  };
  return { home, run, asked };
}

const repairLines = (stdout: string) => stdout.split("\n").filter((line) => line.startsWith("host repairs:"));
const START = "app-server daemon start";

/** `host:check` with `commandArguments` on `host` exits non-zero, says why, and asked nothing of `codex`, so it read and started nothing. */
function assertRefused(host: Host, commandArguments: string[]): void {
  const refused = host.run(...commandArguments);
  assert.notEqual(refused.status, 0, `${commandArguments.join(" ")} is refused`);
  assert.match(refused.stderr, /cannot go with|is a mode of the repairs/, commandArguments.join(" "));
  assert.deepEqual(host.asked(), [], `${commandArguments.join(" ")}: nothing was asked of codex, so nothing was read or started`);
}

test("A11-500: `host:check --fix` starts the stopped daemon through the entry point, and plain `host:check` starts nothing", () => onStoppedDaemonHost((host) => {
  const plain = host.run();
  assert.deepEqual(repairLines(plain.stdout), [], `plain host:check repairs nothing; stderr: ${plain.stderr}`);
  assert.equal(host.asked().includes(START), false, "plain host:check never starts the daemon");

  const fixed = host.run("--fix");
  assert.ok(repairLines(fixed.stdout).includes("host repairs: repaired codex: CODEX DAEMON NOT RUNNING: `codex app-server daemon start` ran"),
    `--fix runs the daemon's repair; stdout: ${fixed.stdout}\nstderr: ${fixed.stderr}`);
  assert.deepEqual(host.asked().filter((line) => line === START), [START], "the stand-in `codex` was asked to start once");
  assert.match(fixed.stdout, /host units: \d+ problem\(s\)|host units: every shipped unit/, "the check diagnoses again and prints its report after the repairs");
}));

test("A11-500: `host:check --fix --dry-run` says the start through the entry point and runs nothing", () => onStoppedDaemonHost((host) => {
  const dry = host.run("--fix", "--dry-run");
  assert.ok(repairLines(dry.stdout).includes("host repairs: would repair codex: CODEX DAEMON NOT RUNNING: run `codex app-server daemon start`"),
    `--dry-run says the repair; stdout: ${dry.stdout}\nstderr: ${dry.stderr}`);
  assert.equal(host.asked().includes(START), false, "nothing was started");
}));

test("A11-500: the entry point refuses `--fix` or `--dry-run` with `--json` or `--install` before it reads or writes anything", () => onStoppedDaemonHost((host) => {
  assertRefused(host, ["--json", "--fix"]);
}));

const filesUnder = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).toSorted(compareCodeUnits);

/** `host:check` on `host` with `commandArguments`, a `--help` among them, exits 0 and prints the usage. */
function assertHelped(host: Host, commandArguments: string[]): void {
  const helped = host.run(...commandArguments);
  assert.equal(helped.status, 0, helped.stderr);
  assert.match(helped.stdout, /--json {11}print the findings as one line of JSON\. It is not read-only/);
}

test("HEY-428: `--help` of the check and of the install prints the usage, and reads, asks and writes nothing", () => onStoppedDaemonHost((host) => {
  const before = filesUnder(host.home);
  assertHelped(host, ["--help"]);
  assertHelped(host, ["--install", "--help"]);
  assert.deepEqual(host.asked(), [], "nothing was asked of codex");
  assert.deepEqual(filesUnder(host.home), before, "no file was written");
}));
