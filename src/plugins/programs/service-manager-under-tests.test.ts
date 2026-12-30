/** HEY-373: in a test run, what `launchctl` and `systemctl` may be asked. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BASE_ENV, RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";
import { TEST_GH_GUARD_ENV } from "../../test-host/test-run-gh/test-run-markers.ts";
import { accountMemoryBase } from "../../ticket-mode/memory-folder/place.ts";
import { assertServiceManagerAllowed, refuseServiceManager, SERVICE_UNITS_ENV } from "./service-manager-under-tests.ts";
import type { ServiceManagerAsk } from "./service-manager-under-tests.types.ts";

/** A test run whose `PATH` reaches no stand-in: `/nowhere` holds no program. */
const RUN = { [RUN_ROOT_ENV]: "/nowhere/run-1", PATH: "/nowhere/bin" };
const OWN = { ...RUN, [SERVICE_UNITS_ENV]: "atomaut-ticket-HEYTEST_1-,io.github.atomaut.test-" };
const LABEL = "gui/501/io.github.atomaut.listener";

const systemctl = (words: string, environment: Record<string, string> = RUN) => refuseServiceManager("systemctl", words.split(" "), environment);
const launchctl = (words: string, environment: Record<string, string> = RUN) => refuseServiceManager("launchctl", words.split(" "), environment);

function assertRefusedEach(refusals: Record<string, string | null>): void {
  for (const [call, refusal] of Object.entries(refusals)) assert.match(refusal ?? "it ran", /^refused: /, call);
}

function assertRanEach(refusals: Record<string, string | null>): void {
  for (const [call, refusal] of Object.entries(refusals)) assert.equal(refusal, null, call);
}

const asked = (ask: ServiceManagerAsk, calls: readonly string[], environment?: Record<string, string>) => Object.fromEntries(calls.map((words) => [words, ask(words, environment)]));

test("every change, unknown verb and call naming a shipped unit is refused", () => {
  assertRefusedEach(asked(systemctl, ["--user daemon-reload", "--user reset-failed", "--user stop other.service", "--user frobnicate", "--user is-active atomaut-instance.service",
    "--user show -p LoadState agent-org-ui.service", "--user show atomaut-ticket-*.service", "--user disable --now monitoring-vector.service", "reboot"]));
  assertRefusedEach(asked(launchctl, [`bootstrap gui/501 /home/u/Library/LaunchAgents/io.github.atomaut.listener.plist`, `bootout ${LABEL}`, `kickstart -k ${LABEL}`, `disable ${LABEL}`, `print ${LABEL}`,
    "print gui/501/io.github.agent-org.ui", "stop com.example.other"]));
});

test("a read verb that names no shipped unit runs", () => {
  assertRanEach(asked(systemctl, ["--user show-environment", "--user list-units --state=activating", "--user show -p ActiveState other.service", "--user show --property Id other.service"]));
  assertRanEach(asked(launchctl, ["print gui/501", "print-disabled gui/501", "list"]));
});

test("a test's own units are changed and read, and nothing beside them", () => {
  assertRanEach(asked(systemctl, ["--user stop atomaut-ticket-HEYTEST_1-web.service", "--user show atomaut-ticket-*.service", "--user set-property --runtime atomaut-ticket-HEYTEST_1-x.slice CPUWeight=5"], OWN));
  assertRanEach(asked(launchctl, ["bootout gui/501/io.github.atomaut.test-a", "bootstrap gui/501 /tmp/io.github.atomaut.test-a.plist"], OWN));
  assertRefusedEach(asked(systemctl, ["--user daemon-reload", "--user stop atomaut-instance.service", "--user stop atomaut-ticket-HEYTEST_1-web.service atomaut-ui.service"], OWN));
  assertRefusedEach(asked(launchctl, [`bootout ${LABEL}`], OWN));
});

test("a test with units of its own still reads no shipped unit, and lists only what covers its own", () => {
  assertRefusedEach(asked(systemctl, ["--user show atomaut-instance.service", "--user is-active agent-org-ui.service", "--user show atomaut-*.service", "--user show atomaut-ticket-HEYTEST_2-*.service",
    "--user show atomaut-ticket-HEYTEST_1-web.service atomaut-ui.service"], OWN));
  assertRefusedEach(asked(launchctl, [`print ${LABEL}`], OWN));
  assertRanEach(asked(systemctl, ["--user show --property=Id,ActiveState atomaut-ticket-*.service", "--user show other.service", "--user is-active atomaut-ticket-HEYTEST_1-web.service"], OWN));
  assertRanEach(asked(launchctl, ["print gui/501", "print gui/501/io.github.atomaut.test-a"], OWN));
});

test("an entry without `test` in it opens nothing", () => {
  const environment = { ...RUN, [SERVICE_UNITS_ENV]: "atomaut-,io.github." };
  assertRefusedEach({ ...asked(systemctl, ["--user stop atomaut-instance.service"], environment), ...asked(launchctl, [`bootout ${LABEL}`], environment) });
});

test("each marker makes a test run, and with none of them nothing is refused", () => {
  const change = "--user stop atomaut-instance.service";
  const bare = { PATH: "/usr/bin" };
  assertRefusedEach({ "run root": systemctl(change, { ...bare, [RUN_ROOT_ENV]: "/nowhere/run-1" }), "the guard named": systemctl(change, { ...bare, [TEST_GH_GUARD_ENV]: "/nowhere/guard" }),
    "guard on PATH": systemctl(change, { PATH: "/nowhere/agent-org-test-gh-AbC123:/usr/bin" }) });
  assert.equal(systemctl(change, bare), null);
});

test("the program is read by its base name and behind sudo, and no other program is asked about", () => {
  const change = ["--user", "stop", "atomaut-instance.service"];
  assertRefusedEach({ absolute: refuseServiceManager("/usr/bin/systemctl", change, RUN), sudo: refuseServiceManager("sudo", ["systemctl", "reboot"], RUN),
    "sudo with flags": refuseServiceManager("/usr/bin/sudo", ["-n", "-u", "root", "/usr/bin/systemctl", "reboot"], RUN) });
  assertRanEach({ "systemd-run": refuseServiceManager("systemd-run", ["--user", "true"], RUN), "sudo of another program": refuseServiceManager("sudo", ["apt", "update"], RUN) });
});

test("no form of sudo's flags hides the manager behind it", () => {
  const forms = [["-nu", "root", "systemctl", "reboot"], ["-p", "", "systemctl", "reboot"], ["--prompt", "word", "systemctl", "reboot"], ["-h", "elsewhere", "-C", "3", "/usr/bin/systemctl", "reboot"]];
  assertRefusedEach(Object.fromEntries(forms.map((commandArguments) => [commandArguments.join(" "), refuseServiceManager("sudo", commandArguments, RUN)])));
});

/** A directory holding an executable file for each of `names`, standing for a program. */
function programs(...names: string[]): string {
  const directory = temporaryDirectory("stand-ins-");
  for (const name of names) {
    writeFileSync(join(directory, name), "");
    chmodSync(join(directory, name), 0o755);
  }
  return directory;
}

test("a program found inside the run root or the temporary directory is a stand-in and runs", () => {
  const directory = programs("systemctl");
  const change = ["--user", "stop", "atomaut-instance.service"];
  assertRanEach({ "in the run root": refuseServiceManager("systemctl", change, { [RUN_ROOT_ENV]: directory, PATH: `/nowhere:${directory}` }),
    "in TMPDIR": refuseServiceManager("systemctl", change, { ...RUN, TMPDIR: directory, PATH: directory }),
    "by its path": refuseServiceManager(join(directory, "systemctl"), change, RUN) });
});

test("a stand-in is found under the runs' base by a child given only PATH and HOME", () => {
  const directory = programs("systemctl");
  const bare = { PATH: `/nowhere/agent-org-test-gh-AbC123:${directory}`, HOME: "/nowhere/home", [BASE_ENV]: dirname(directory) };
  assertRanEach({ "no run root and no TMPDIR": refuseServiceManager("systemctl", ["--user", "stop", "atomaut-instance.service"], bare) });
});

test("HEY-487: a stand-in under the account's memory base, where a suite's run root can be, is found by a child given only PATH and HOME", { skip: existsSync("/dev/shm") ? false : "no /dev/shm here" }, () => {
  mkdirSync(accountMemoryBase(), { recursive: true, mode: 0o700 });
  const directory = temporaryDirectory("run-t-stand-in-", accountMemoryBase());
  after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "systemctl"), "", { mode: 0o755 });
  const bare = { PATH: `/nowhere/agent-org-test-gh-AbC123:${directory}`, HOME: "/nowhere/home" };
  assertRanEach({ "in memory": refuseServiceManager("systemctl", ["--user", "stop", "atomaut-instance.service"], bare) });
});

test("a link in the temporary directory to a program outside it is no stand-in", () => {
  const directory = temporaryDirectory("stand-in-link-");
  symlinkSync(process.execPath, join(directory, "systemctl"));
  assertRefusedEach({ link: systemctl("--user stop atomaut-instance.service", { ...RUN, PATH: directory }) });
});

test("behind a real sudo a stand-in on PATH covers nothing, and a stand-in sudo does", () => {
  const onlySystemctl = programs("systemctl");
  assertRefusedEach({ "stand-in systemctl": refuseServiceManager("sudo", ["systemctl", "reboot"], { ...RUN, PATH: onlySystemctl }) });
  assertRanEach({ "stand-in sudo": refuseServiceManager("sudo", ["systemctl", "reboot"], { ...RUN, PATH: programs("sudo") }) });
});

test("the refusal names the call, the test file and the variable to set", () => {
  const runRoot = temporaryDirectory("run-root-");
  const temporary = join(runRoot, "src@-install@-some.test.ts", "made");
  mkdirSync(temporary, { recursive: true });
  const refusal = systemctl("--user stop atomaut-ui.service", { [RUN_ROOT_ENV]: runRoot, TMPDIR: temporary, PATH: "/nowhere" }) ?? "";
  assert.match(refusal, /^refused: src\/install\/some\.test\.ts may not run `systemctl --user stop atomaut-ui\.service`/);
  assert.match(refusal, new RegExp(SERVICE_UNITS_ENV));
  assert.match(systemctl("--user daemon-reload") ?? "", /^refused: a test may not run/);
  assert.throws(() => assertServiceManagerAllowed("systemctl", ["--user", "daemon-reload"], RUN), /HEY-373/);
});
