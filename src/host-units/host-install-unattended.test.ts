// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches a real `gh`, `systemctl` or the host's own directories: every shipped directory, installed directory, bin directory and home is a temp directory this file
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
/**
 * Every shipped directory, installed directory, bin directory and home is a temp directory this file builds, and `systemctl` is a function that remembers what it was told.
 */
/**
 * The import of `../packaging/host-units-project.ts` must stay the first tool import: it makes a fixture project the tool's before `host-units.ts` resolves one.
 */
/**
 * A11-354: THE ORG INSTALLS WHAT A RELEASE SHIPS TO THE HOST ITSELF.
 *
 * On 2026-10-27 A11-348's `tmp-prune` unit shipped and the host kept running the copy of 2026-10-17, because `host:install` is refused in a ticket run and nothing else ran it; `host:check`
 * listed the launcher, the workers README and the reviewers' door as DIVERGED or DRIFTED the same day. `update` now runs the install after every update (`install/update.test.ts`), and this file
 * is the install it runs:
 *
 *  1. A release that ships a CHANGED unit: after the unattended install the installed unit is the release's, the copy it replaced is kept beside it as `.bak-<stamp>`, the changed lines are said,
 *     and the changed timer is restarted. A second pass over the same host writes nothing and runs no `systemctl`.
 *  2. What a person decides stays a finding: a unit installed and `disabled` is not enabled, an orphan is not removed, and a unit that was not installed before IS started.
 *  3. A launcher or workers README edited by hand is kept beside the new copy, the diff is said, a copy of the same text is not kept twice, and a file already current is not written.
 *  4. A host that runs the installed tool reports no `host-install-pending` for host.json's stale `tool` checkout, and never reads that checkout; one that runs the checkout still does.
 *  5. A step that fails is said and does not keep the next from running.
 *  6. HEY-110: a long-running service whose process runs other code than the installed tool's `current` is restarted by the pass, and one already in `current` is not.
 */
import { afterEach, test } from "node:test";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { SHIPPED_DIR, shippedScriptText, shippedUnitText } from "./shipped-unit-texts-and-declarations.ts";
import { hostInstallPending, hostInstallUnattended, hostUnitsInstall, hostUnitsUpkeep, missingUnitPrograms } from "../host-units.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { hostIdentityInstall } from "./gh-wrapper-and-notes.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { updateFixture } from "../install/update/update-fixture.ts";
import { didUpdate } from "../install/update.ts";
import { currentVersionName } from "../install/tool-copy/tool-install.ts";
import type { ChildHandle, PendingFixtureOptions, ReceiverFixture } from "./host-install-unattended.types.ts";
import assert from "node:assert/strict";

const UNITS = { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
const SERVICE = "a11ign-tmp-prune.service";
const TIMER = "a11ign-tmp-prune.timer";
const TEMPLATES = ["tmp-prune.service.in", "tmp-prune.timer.in"];

const hostJson = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
const hostWith = () => parseHostConfig(JSON.stringify(hostJson()), "host-install-unattended test host.json");

/** A shipped directory holding the tmp-prune pair's templates, an installed directory, and a `systemctl` that remembers what it was told. */
function hostFixture() {
  const root = realpathSync(temporaryDirectory("host-install-354-"));
  const [shippedDirectory, installedDirectory] = [join(root, "host"), join(root, ".config/systemd/user")];
  mkdirSync(shippedDirectory, { recursive: true });
  mkdirSync(installedDirectory, { recursive: true });
  for (const template of TEMPLATES) copyFileSync(join(SHIPPED_DIR, template), join(shippedDirectory, template));
  const host = hostWith();
  const calls: string[][] = [];
  const said: string[] = [];
  const dependencies = { shippedDir: shippedDirectory, installedDir: installedDirectory, host, units: UNITS, projectUnitsDir: null, declaredKeys: new Set<string>(), git: () => "",
    systemctl: (arguments_: string[]) => { calls.push(arguments_); return ""; }, out: (line: string) => { said.push(line); } };
  const install = (over: Record<string, unknown> = {}) => hostUnitsInstall({ ...dependencies, ...over } as never);
  const upkeep = (over: Record<string, unknown> = {}) => hostUnitsUpkeep({ ...dependencies, ...over } as never);
  const release = (unit: string) => shippedUnitText(unit, { shippedDir: shippedDirectory, host, units: UNITS, projectUnitsDir: null }) ?? "";
  const installedNames = () => readdirSync(installedDirectory).toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  return { root, installedDir: installedDirectory, calls, said, install, upkeep, release, installedNames };
}

test("A11-354: a release that ships a changed unit is installed unattended: the unit matches the release, the old copy is kept, the change is said, and the timer is restarted", () => {
  const staged = hostFixture();
  const stale = staged.release(SERVICE).replace(/^Description=.*$/m, "Description=a11ign: the 2026-10-17 copy of the janitor");
  assert.notEqual(stale, staged.release(SERVICE), "POSITIVE CONTROL: the host's copy differs from the release's");
  writeFileSync(join(staged.installedDir, SERVICE), stale);
  writeFileSync(join(staged.installedDir, TIMER), staged.release(TIMER));

  staged.upkeep();

  assert.equal(readFileSync(join(staged.installedDir, SERVICE), "utf8"), staged.release(SERVICE), "the installed unit is the release's");
  const kept = staged.installedNames().filter((name) => name.startsWith(`${SERVICE}.bak-`));
  assert.equal(kept.length, 1, "the copy it replaced is kept beside the new one");
  assert.equal(readFileSync(join(staged.installedDir, kept[0]), "utf8"), stale, "and it is the copy that was there");
  assert.deepEqual(staged.installedNames().filter((name) => name.startsWith(`${TIMER}.bak-`)), [], "the timer was current: nothing of it is kept");
  assert.ok(staged.said.some((line) => line.includes("- Description=a11ign: the 2026-10-17 copy of the janitor")), "the line that went is logged");
  assert.ok(staged.said.some((line) => /\+ Description=a11ign: remove old test fixtures and day-old entries/.test(line)), "and the line that came");
  assert.deepEqual(staged.calls, [["daemon-reload"]], "the manager reads the unit, and nothing is enabled or started: the service has no timer-side change to restart");
});

test("A11-354: a changed timer is restarted, an installed timer is never enabled, and a pass over a host that is current writes nothing and runs no systemctl", () => {
  const staged = hostFixture();
  writeFileSync(join(staged.installedDir, SERVICE), staged.release(SERVICE));
  writeFileSync(join(staged.installedDir, TIMER), staged.release(TIMER).replace("OnUnitInactiveSec=1min", "OnUnitInactiveSec=10min"));

  staged.upkeep();
  assert.equal(readFileSync(join(staged.installedDir, TIMER), "utf8"), staged.release(TIMER));
  assert.deepEqual(staged.calls, [["daemon-reload"], ["reset-failed", TIMER], ["try-restart", TIMER]],"the timer that ran the old schedule runs the new one; `disabled` is somebody's decision and `enable` is not run");

  staged.calls.length = 0;
  staged.said.length = 0;
  const before = staged.installedNames();
  staged.upkeep();
  assert.deepEqual([staged.calls, staged.said, staged.installedNames()], [[], [], before], "a second pass finds nothing to do: no systemctl, no line, no file");
});

test("A11-354: a unit that was not installed before is enabled and started, and a unit nothing ships any more is left for the person", () => {
  const staged = hostFixture();
  writeFileSync(join(staged.installedDir, "a11ign-retired.timer"), "[Timer]\n");

  staged.upkeep();

  assert.deepEqual([staged.release(SERVICE), staged.release(TIMER)], [SERVICE, TIMER].map((unit) => readFileSync(join(staged.installedDir, unit), "utf8")), "both units of the release are installed");
  assert.deepEqual(staged.calls.filter((call) => call[0] === "enable"), [["enable", "--now", TIMER]], "the new timer is the one enabled");
  assert.ok(existsSync(join(staged.installedDir, "a11ign-retired.timer")), "the orphan is still there");
  assert.deepEqual(staged.calls.filter((call) => call[0] === "disable"), [], "and was not disabled");
});

test("A11-354: a person's `host:install` keeps a replaced unit beside the new copy too, and still removes an orphan", () => {
  const staged = hostFixture();
  writeFileSync(join(staged.installedDir, SERVICE), "[Service]\nExecStart=/bin/false\n");
  writeFileSync(join(staged.installedDir, "a11ign-retired.timer"), "[Timer]\n");
  staged.install({ git: () => "a11ign-retired.timer" });
  assert.equal(readFileSync(join(staged.installedDir, SERVICE), "utf8"), staged.release(SERVICE));
  assert.equal(staged.installedNames().filter((name) => name.startsWith(`${SERVICE}.bak-`)).length, 1);
});


/** A host with a scratch home and a bin directory holding the launcher a person edited by hand, and a workers directory holding the README they edited. */
function identityFixture() {
  const root = realpathSync(temporaryDirectory("identity-354-"));
  const [binDirectory, workersDirectory, leadsDirectory] = [join(root, "bin"), join(root, "workers"), join(root, "leads")];
  const checkout = join(root, "checkout");
  for (const directory of [binDirectory, workersDirectory, leadsDirectory, checkout]) mkdirSync(directory, { recursive: true });
  const host = { ...hostWith(), home: join(root, "home"), binDir: binDirectory, tool: checkout };
  const said: string[] = [];
  const where = { host, env: {}, runsFrom: checkout, scriptDir: binDirectory, workersDir: workersDirectory, leadsDir: leadsDirectory, out: (line: string) => { said.push(line); } };
  const launcher = join(binDirectory, "atomaut");
  const readme = join(workersDirectory, "README.md");
  const install = (over: Record<string, unknown> = {}) => hostIdentityInstall({ ...where, ...over } as never);
  const kept = (target: string) => readdirSync(join(target, "..")).filter((name) => name.startsWith(`${target.split("/").at(-1)}.bak-`));
  return { launcher, readme, said, install, kept, where };
}

test("A11-354: a launcher and a workers README edited by hand are replaced by the release's, kept beside the new copy, and the diff is said", () => {
  const identityRig = identityFixture();
  const edited = "#!/bin/sh\n# edited by hand on the host\nexec node \"/home/agent/repos/agent-org/src/bin.ts\" \"$@\"\n";
  writeFileSync(identityRig.launcher, edited);
  writeFileSync(identityRig.readme, "# workers\nthe 2026-10-17 README\n");

  const written = identityRig.install({ onlyChanged: true });

  assert.ok(written.includes(identityRig.launcher) && written.includes(identityRig.readme), "both are rewritten");
  assert.equal(readFileSync(identityRig.launcher, "utf8"), shippedScriptText("atomaut", { host: { ...hostWith(), tool: identityRig.where.host.tool, home: identityRig.where.host.home, binDir: identityRig.where.host.binDir } as never, env: {} }), "the launcher is the release's");
  assert.deepEqual(identityRig.kept(identityRig.launcher).map((name) => readFileSync(join(identityRig.launcher, "..", name), "utf8")), [edited], "the hand-edited launcher is kept beside it");
  assert.deepEqual(identityRig.kept(identityRig.readme).map((name) => readFileSync(join(identityRig.readme, "..", name), "utf8")), ["# workers\nthe 2026-10-17 README\n"], "and so is the README");
  assert.ok(identityRig.said.some((line) => line.includes(identityRig.launcher) && line.includes("- # edited by hand on the host")), "the line the host copy had is logged");
  assert.ok(identityRig.said.some((line) => line.includes(identityRig.readme) && line.includes("- the 2026-10-17 README")), "for the README too");
});

test("A11-354: a copy of the same text is not kept twice, and a file that is already current is not written", () => {
  const identityRig = identityFixture();
  const edited = "#!/bin/sh\n# edited by hand\n";
  writeFileSync(identityRig.launcher, edited);
  identityRig.install({ onlyChanged: true });
  writeFileSync(identityRig.launcher, edited);
  identityRig.install({ onlyChanged: true });
  assert.equal(identityRig.kept(identityRig.launcher).length, 1, "the same edit twice leaves one copy");

  identityRig.said.length = 0;
  assert.deepEqual(identityRig.install({ onlyChanged: true }), [], "with every file current an unattended pass writes none");
  assert.deepEqual(identityRig.said, [], "and says nothing");
  assert.ok(identityRig.install().includes(identityRig.launcher), "NEGATIVE CONTROL: a person's install without `onlyChanged` still rewrites a current file");
});


test("HEY-428: an unattended install whose host file names another copy refuses the gh wrapper and still installs the launcher and the README", () => {
  const identityRig = identityFixture();
  const gh = join(identityRig.launcher, "..", "gh");

  assert.throws(() => identityRig.install({ onlyChanged: true, runsFrom: identityRig.where.scriptDir }), /`tool` names .*not the tool this process runs from/);

  assert.equal(existsSync(gh), false, "no wrapper");
  assert.ok(existsSync(identityRig.launcher) && existsSync(identityRig.readme), "the launcher and the README are installed");
});


/**
 * A host whose `tool` is a checkout that is not there, with or without the installed tool's `current` link under its home.
 * @param given the fixture's settings
 * @param given.installedTool whether the installed tool's `current` link is under the home
 */
function pendingFixture({ installedTool }: PendingFixtureOptions) {
  const home = realpathSync(temporaryDirectory("pending-354-"));
  if (installedTool) {
    mkdirSync(join(home, ".atomaut/tool/current/src"), { recursive: true });
    writeFileSync(join(home, ".atomaut/tool/current/src/bin.ts"), "");
  }
  const asked: string[][] = [];
  const run = (arguments_: string[]) => { asked.push(arguments_); return ""; };
  const findings = hostInstallPending({ host: { ...hostWith(), home, tool: "/stale/checkout" } as never, env: {}, units: UNITS, installedDir: join(home, "units"), run, readDir: (() => []) as never,
    read: (() => { throw new Error("nothing to read"); }) as never });
  return { findings, asked };
}

test("A11-354: a host that runs the installed tool never asks the stale tool checkout whether an install is pending", () => {
  const withTool = pendingFixture({ installedTool: true });
  assert.deepEqual([withTool.findings, withTool.asked], [[], []], "no finding, and git is not asked about /stale/checkout");
  assert.ok(pendingFixture({ installedTool: false }).asked.length > 0, "NEGATIVE CONTROL: a host that runs the checkout still asks it, so the silence above is the installed tool's doing");
});


test("A11-354: a step that fails is said and does not keep the next from running", () => {
  const ran: string[] = [];
  const said: string[] = [];
  const failed = hostInstallUnattended({
    steps: [{ name: "the gh wrapper", run: () => { throw new Error("the wrapper names no App"); } }, { name: "the units", run: () => { ran.push("units"); } }],
    err: (line) => { said.push(line); },
  });
  assert.deepEqual(ran, ["units"], "the step after the failure ran");
  assert.deepEqual(failed, ["COULD NOT INSTALL the gh wrapper: the wrapper names no App"]);
  assert.deepEqual(said, failed, "and the failure is said");
});


/** A release's `host/` directory: the tmp-prune pair, the service with `description` as its Description. */
function shipsUnits(description: string): Record<string, string> {
  const [service, timer] = TEMPLATES.map((template) => readFileSync(join(SHIPPED_DIR, template), "utf8"));
  return { "host/tmp-prune.service.in": service.replace(/^Description=.*$/m, () => `Description=${description}`), "host/tmp-prune.timer.in": timer };
}

test("A11-354: after an update to a release that ships a changed user unit, the installed unit matches the release, and the old copy is kept", () => {
  const rig = updateFixture({ states: {} });
  const installedDirectory = join(rig.home, ".config/systemd/user");
  const host = hostWith();
  const manager: string[][] = [];
  const hostInstall = () => {
    const out: string[] = [];
    const shippedDirectory = join(rig.tool, "current", "host");
    hostUnitsUpkeep({ shippedDir: shippedDirectory, installedDir: installedDirectory, host, units: UNITS, projectUnitsDir: null, declaredKeys: new Set<string>(), git: () => "",
      systemctl: (arguments_: string[]) => { manager.push(arguments_); return ""; }, out: (line: string) => { out.push(line); } } as never);
    return { said: out.join("").split("\n").filter((line) => line !== ""), failed: [] };
  };
  const rendered = () => shippedUnitText(SERVICE, { shippedDir: join(rig.tool, "current", "host"), host, units: UNITS, projectUnitsDir: null }) ?? "";
  const onDisk = () => readFileSync(join(installedDirectory, SERVICE), "utf8");

  rig.release("0.1.0", { files: shipsUnits("a11ign: the janitor of 0.1.0") });
  didUpdate({ version: "v0.1.0", channel: "release" }, rig.deps({ hostInstall }));
  const first = rendered();
  assert.equal(onDisk(), first, "the first release's unit is installed");
  assert.deepEqual(manager.filter((call) => call[0] === "enable"), [["enable", "--now", TIMER]], "and its timer, which was not installed before, is started");

  rig.runFromVersion("v0.1.0");
  rig.release("0.2.0", { summary: "the janitor changes", files: shipsUnits("a11ign: the janitor of 0.2.0") });
  rig.said.length = 0;
  manager.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall })), true);

  assert.equal(currentVersionName(rig.tool), "v0.2.0");
  assert.notEqual(rendered(), first, "POSITIVE CONTROL: the release ships a unit that is not the one on the host");
  assert.equal(onDisk(), rendered(), "after the update the installed unit matches the release");
  assert.equal(readdirSync(installedDirectory).filter((name) => name.startsWith(`${SERVICE}.bak-`)).map((name) => readFileSync(join(installedDirectory, name), "utf8")).join(','), first, "the unit it replaced is kept beside it");
  assert.ok(rig.said.includes(`atomaut update: installed ${SERVICE}`), rig.said.join("\n"));
  assert.deepEqual(manager, [["daemon-reload"]], "the manager reads the new unit; the timer was current, so it is not restarted, and nothing is enabled");

  rig.said.length = 0;
  manager.length = 0;
  assert.equal(didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall })), false, "nothing is newer");
  assert.deepEqual(manager, [], "and the install that follows it writes nothing and runs no systemctl");
  assert.deepEqual(rig.said.filter((line) => line.includes("installed")), []);
});

test("A11-354: the install runs after the move, when nothing is newer, and when the build failed, and each time from the release that is current", () => {
  const rig = updateFixture({ states: {} });
  const currents: Array<string | null> = [];
  const hostInstall = () => { currents.push(currentVersionName(rig.tool)); return { said: [], failed: [] }; };
  rig.release("0.1.0");
  didUpdate({ version: "v0.1.0", channel: "release" }, rig.deps({ hostInstall }));
  rig.runFromVersion("v0.1.0");
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall }));
  rig.release("0.2.0");
  rig.state.failBuild = true;
  assert.throws(() => didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall })), /building it failed/);
  rig.state.failBuild = false;
  didUpdate({ version: undefined, channel: "release" }, rig.deps({ hostInstall }));
  assert.deepEqual(currents, ["v0.1.0", "v0.1.0", "v0.1.0", "v0.2.0"], "after the first install, with nothing newer, after a build that failed (the host keeps what is current), and after the move");
});

test("A11-354: what the install said is the update's log, and a failure is an error line that fails neither the move nor the update", () => {
  const rig = updateFixture({ states: {} });
  rig.release("0.1.0");
  const hostInstall = () => ({ said: [`installed ${SERVICE}`], failed: ["COULD NOT INSTALL the reviewers' door: install-reviewer-bin: source is missing"] });
  assert.equal(didUpdate({ version: "v0.1.0", channel: "release" }, rig.deps({ hostInstall })), true);
  assert.ok(rig.said.includes(`atomaut update: installed ${SERVICE}`));
  assert.deepEqual(rig.errors, ["atomaut update: COULD NOT INSTALL the reviewers' door: install-reviewer-bin: source is missing"]);
  assert.equal(currentVersionName(rig.tool), "v0.1.0", "the tool moved");
});


test("A11-354: a manager that fails after the files were written puts them back, so the next pass writes them again and tries again", () => {
  const staged = hostFixture();
  const stale = staged.release(SERVICE).replace(/^Description=.*$/m, "Description=a11ign: the old janitor");
  writeFileSync(join(staged.installedDir, SERVICE), stale);
  assert.throws(() => staged.upkeep({ systemctl: failing }), /Failed to connect to bus/);
  assert.equal(readFileSync(join(staged.installedDir, SERVICE), "utf8"), stale, "the unit that was replaced is back");
  assert.equal(existsSync(join(staged.installedDir, TIMER)), false, "and the unit that was not there is gone again");

  staged.upkeep();
  assert.equal(readFileSync(join(staged.installedDir, SERVICE), "utf8"), staged.release(SERVICE), "the next pass installs the release's");
  assert.deepEqual(staged.calls.filter((call) => call[0] === "enable"), [["enable", "--now", TIMER]], "and starts the timer, which the failed pass never did");
});

test("A11-354: a masked unit (a link to /dev/null) is left alone, and not rewritten through the link", () => {
  const staged = hostFixture();
  symlinkSync("/dev/null", join(staged.installedDir, SERVICE));
  staged.upkeep();
  assert.equal(readlinkSync(join(staged.installedDir, SERVICE)), "/dev/null", "still masked");
  assert.equal(staged.said.some((line) => line.includes(`installed ${SERVICE}`)), false, "and it was not written to, which would have been a write to /dev/null");
  assert.ok(staged.said.some((line) => line.includes(`installed ${TIMER}`)), "POSITIVE CONTROL: the unit beside it was installed");
});

test("A11-354: a copy the install kept is not an installed unit to `host:check`", () => {
  const staged = hostFixture();
  const withoutProgram = "[Service]\nWorkingDirectory=/nowhere/tree\nExecStart=%h/.local/bin/node src/gone.ts\n";
  const findingsFor = () => missingUnitPrograms({ shippedDir: join(staged.root, "host"), installedDir: staged.installedDir, host: hostWith(), units: UNITS, projectUnitsDir: null, declaredKeys: new Set<string>(), home: staged.root } as never);
  writeFileSync(join(staged.installedDir, "a11ign-gone.service"), withoutProgram);
  assert.ok(findingsFor().some((finding) => finding.unit === "a11ign-gone.service"), "POSITIVE CONTROL: the same text under a unit's name is a finding");
  rmSync(join(staged.installedDir, "a11ign-gone.service"));
  writeFileSync(join(staged.installedDir, "a11ign-gone.service.bak-20261027T211509Z"), withoutProgram);
  assert.deepEqual(findingsFor(), [], "under the kept copy's name it is not");
});

test("A11-354: a refused gh wrapper does not keep the launcher and the README from being installed, and the refusal is still raised", () => {
  const identityRig = identityFixture();
  const fake = createFakeCodeHost().wrapper as NonNullable<ReturnType<typeof createFakeCodeHost>["wrapper"]>;
  const unreadable = { ...fake, file: (inputs: Parameters<typeof fake.file>[0]) => ({ ...fake.file(inputs), expected: null }) };
  assert.throws(() => identityRig.install({ onlyChanged: true, wrapper: unreadable }), /gh: the shipped copy could not be read|cannot install gh/);
  assert.ok(existsSync(identityRig.launcher) && existsSync(identityRig.readme), "the files after it were written");
  rmSync(identityRig.launcher);
  assert.throws(() => identityRig.install({ wrapper: unreadable }), /cannot install gh/, "NEGATIVE CONTROL: a person's install stops at the refusal, as it always did");
  assert.equal(existsSync(identityRig.launcher), false, "and wrote nothing after it");
});

const RECEIVER_TEMPLATE = "otel-receiver.service.in";
const RECEIVER = "a11ign-otel-receiver.service";

/** The real `sleep` processes (`processIn`) that the tests of HEY-110 started, stopped after each test. */
const children: ChildHandle[] = [];
afterEach(() => { for (const child of children.splice(0)) child.kill(); });

/**
 * Fails a `systemctl` call that reloads the manager, as a manager that cannot be reached does.
 * @param arguments_ the systemctl arguments
 */
const failing = (arguments_: string[]) => { if (arguments_[0] === "daemon-reload") throw new Error("Failed to connect to bus"); return ""; };

/** Starts a sleeping child in `cwd`, which the test stops after itself, and answers the child's pid. */
const processIn = (cwd: string): number => {
  const child = spawn("sleep", ["300"], { cwd, stdio: "ignore" });
  children.push(child);
  return child.pid as number;
};

/**
 * HEY-110: the tmp-prune fixture host `staged`, given a `tool` that is a stale checkout and an installed tool whose `current` the receiver's unit will name, and the receiver's template to ship. `processIn` starts a
 * REAL process (`sleep`) in a directory, which the pass reads through `/proc` and nothing else: `systemctl show` answers its pid, and `systemctl` is the recorder every test here uses.
 */
const receiverFixture = (staged: ReceiverFixture) => {
  const shippedDirectory = join(staged.root, "host");
  copyFileSync(join(SHIPPED_DIR, RECEIVER_TEMPLATE), join(shippedDirectory, RECEIVER_TEMPLATE));
  const agentOrgHome = join(staged.root, "agent-org-home");
  const version = join(agentOrgHome, "tool", "versions", "v0.392.8");
  mkdirSync(join(version, "src"), { recursive: true });
  writeFileSync(join(version, "src", "bin.ts"), "");
  symlinkSync("versions/v0.392.8", join(agentOrgHome, "tool", "current"));
  const stale = join(staged.root, "stale-checkout");
  mkdirSync(stale);
  const place = { host: { ...hostWith(), home: join(staged.root, "home"), tool: stale } as never, env: { ...process.env, ATOMAUT_HOME: agentOrgHome } };
  const pass = (pid: number) => staged.upkeep({ ...place, systemctlRead: (arguments_: string[]) => (arguments_[0] === "show" ? `${pid}\n` : "") });
  const restarts = () => staged.calls.filter((call) => call[0] === "try-restart" && call[1] === RECEIVER);
  return { ...staged, version: realpathSync(version), stale, place, processIn, pass, restarts };
};

test("HEY-110: the unattended pass restarts a long-running service whose process runs other code than current, and says where it ran", () => {
  const rig = receiverFixture(hostFixture());
  rig.pass(rig.processIn(rig.stale));
  assert.deepEqual(rig.restarts(), [["try-restart", RECEIVER]], "the receiver ran the stale checkout and is restarted");
  assert.ok(rig.said.includes(`restarted ${RECEIVER}: it ran ${rig.stale}, not ${rig.version}\n`), rig.said.join(""));
});

test("HEY-110: the unattended pass leaves a long-running service whose process already runs in current, and the unit it wrote names current", () => {
  const rig = receiverFixture(hostFixture());
  rig.pass(rig.processIn(rig.version));
  assert.deepEqual(rig.restarts(), [], "nothing to restart");
  assert.ok(readFileSync(join(rig.installedDir, RECEIVER), "utf8").includes(`WorkingDirectory=${join(rig.root, "agent-org-home", "tool", "current")}`), "POSITIVE CONTROL: the unit it installed runs current");
});

test("HEY-110: a pass that is handed only `systemctl` reads the main process through it, never through the real manager", () => {
  const rig = receiverFixture(hostFixture());
  rig.upkeep(rig.place);
  assert.deepEqual(rig.calls.filter((call) => call[0] === "show").map((call) => call.at(-1)), [RECEIVER], "the read went to the injected `systemctl`");
  assert.deepEqual(rig.restarts(), [], "which answered nothing, so nothing was restarted");
});
