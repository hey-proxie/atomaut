// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads the sources, and calls each exported caller with a change that is refused before anything starts; nothing reaches `gh`
/** HEY-373: every module that changes a service asks the one refusal before it starts the manager. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resetFailedUnits } from "../../crash-recover-program.ts";
import { REBOOT_ARGV, realRun } from "../../host-kernel-program.ts";
import { defaultSystemctl } from "../../host-units/host-drift-findings-and-notes/systemd-unit-state.ts";
import { defaultRun, runWithin } from "../../install/service/command-runs.ts";
import { runShown } from "../../monitoring/install-program.ts";
import { runQuietly } from "../../monitoring/refresh.ts";
import { disableTimerNow } from "../../shadow-window/window-end.ts";
import { liveUnitSeams } from "../../ticket-mode/ticket-process/machine.ts";
import { restartLongRunning } from "../../update-tool-program.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** The modules that change a service with a spawn of their own, each of which asks the refusal. */
const ROUTED = [
  "src/crash-recover-program.ts",
  "src/host-kernel-program.ts",
  "src/host-units/host-drift-findings-and-notes/systemd-unit-state.ts",
  "src/install/service/command-runs.ts",
  "src/monitoring/install-program.ts",
  "src/monitoring/refresh.ts",
  "src/shadow-window/window-end.ts",
  "src/ticket-mode/ticket-process/machine.ts",
  "src/update-tool-program.ts",
];

/** The modules that start a manager and need not ask, and why. */
const EXEMPT: Readonly<Record<string, string>> = {
  "src/messaging/host-readers.ts": "reads: `--user show`",
  "src/messaging/replies/reply-cli-program.ts": "reads: `assertReadOnlySystemctl` refuses the rest",
  "src/messaging/watch/watch-list-program.ts": "reads: `assertReadOnlySystemctl` refuses the rest",
  "src/monitoring/load-program.ts": "reads: `show`",
  "src/ticket-mode/board-routes/host-route.ts": "reads: the state probes of `service-state.ts`, and `show` for `units-down`",
  "src/ticket-mode/host-memory/reading.ts": "reads: `show`",
  "src/ticket-mode/jobserver/budget-host.ts": "changes only the scopes it made itself",
  "src/ticket-mode/run-scope/live.ts": "reads: `show`",
  "src/wake/ci-class-and-spares/interrupted-work-recovery.ts": "reads: `show`",
  "src/work-gate/reads.ts": "reads: `show`",
};

/** A program started by its literal name. One held in a variable is not seen: `ROUTED` names those that are known. */
const STARTS = /\b(?:execFile|execFileSync|execFileAsync|exec|spawn|spawnSync|guardedRunner)\(\s*["'`](?:\/usr\/bin\/|\/bin\/)?(?:systemctl|launchctl)["'`]/;

const sources = (directory: string): string[] => readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
  return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
});

const textOf = (path: string) => readFileSync(join(ROOT, path), "utf8");

test("no source starts launchctl or systemctl by name outside the routed modules and the listed ones", () => {
  const starting = [...sources("src"), ...sources("plugins")].filter((path) => STARTS.test(textOf(path)));
  assert.deepEqual(starting.filter((path) => !ROUTED.includes(path) && !Object.hasOwn(EXEMPT, path)), []);
  assert.deepEqual(Object.keys(EXEMPT).filter((path) => !starting.includes(path)), [], "a listed module that starts no manager is a stale entry");
});

test("each routed module asks the refusal", () => {
  assert.deepEqual(ROUTED.filter((path) => !/\b(?:assertServiceManagerAllowed|refuseUnderTests)\(/.test(textOf(path))), []);
});

/** A unit no machine has, so a caller that did not ask would change nothing. */
const NO_SUCH_UNIT = "atomaut-hey373-no-such-unit.service";

test("the exported callers refuse in a test run", async () => {
  assert.throws(() => defaultSystemctl(["stop", NO_SUCH_UNIT]), /HEY-373/);
  assert.throws(() => disableTimerNow(NO_SUCH_UNIT), /HEY-373/);
  await assert.rejects(liveUnitSeams().stop(NO_SUCH_UNIT), /HEY-373/);
  const said: string[] = [];
  restartLongRunning([NO_SUCH_UNIT], { out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } } });
  assert.match(said.join("\n"), /HEY-373/);
});

test("the crash recovery and the kernel reboot refuse before anything is started", () => {
  const started: string[] = [];
  const spawn = (file: string, commandArguments: string[]) => {
    started.push([file, ...commandArguments].join(" "));
    return "";
  };
  assert.throws(() => resetFailedUnits(spawn), /HEY-373/);
  assert.throws(() => realRun([...REBOOT_ARGV], spawn), /HEY-373/);
  assert.deepEqual(started, []);
});

test("the monitoring install and its update refresh refuse before anything is started", () => {
  const started: string[] = [];
  const spawn = (file: string, commandArguments: string[]) => { started.push([file, ...commandArguments].join(" ")); };
  const change = ["--user", "restart", "monitoring-vector.service"];
  assert.throws(() => runShown("systemctl", change, spawn), /HEY-373/);
  assert.throws(() => runQuietly("systemctl", change, spawn), /HEY-373/);
  assert.deepEqual(started, []);
});

const failing = (): never => {
  throw Object.assign(new Error("Command failed"), { stdout: "bad file", stderr: "line 3" });
};

test("the monitoring runners start any other program as before, and the refresh's failure keeps what it printed", () => {
  const started: unknown[] = [];
  const spawn = (file: string, commandArguments: string[], options: object) => { started.push([file, commandArguments, options]); };
  runShown("docker", ["compose"], spawn);
  runQuietly("vector", ["validate"], spawn);
  assert.deepEqual(started, [["docker", ["compose"], { stdio: "inherit" }], ["vector", ["validate"], { encoding: "utf8", stdio: "pipe" }]]);
  assert.throws(() => runQuietly("vector", ["validate"], failing), { message: "Command failed\nbad file\nline 3" });
});

test("the service commands' own runner refuses in this process's environment", () => {
  const commandArguments = ["--user", "stop", NO_SUCH_UNIT];
  assert.match(defaultRun("systemctl", commandArguments).stderr, /HEY-373/);
  assert.match(runWithin("systemctl", commandArguments, 1_000).stderr, /HEY-373/);
});
