/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { after, test } from "node:test";

import { LONG_RUNNING_TEMPLATES } from "../../host-config/unit-templates.ts";
import { declaredCompileCache } from "../../host-units/host-drift-findings-and-notes/compile-cache-checks.ts";
import { orphanedUnits } from "../../host-units/host-drift-findings-and-notes/orphaned-units-findings.ts";
import { unitDrift, unitState } from "../../host-units/host-drift-findings-and-notes/systemd-unit-state.ts";
import { OPTIONAL_UNITS, SHIPPED_DIR, shippedUnits, shippedUnitText, TOOL_ENTRIES } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { declaredProjectKeys } from "../../host-units/shipped-unit-texts-and-declarations/template-refusal-rules.ts";
import { hostUnitsInstall } from "../../host-units/unit-install/unit-install-passes.ts";
import { unclassifiedEntries } from "../../host-units/unit-install/unit-writes.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { systemctlStub, WITHOUT_MESSAGING } from "../host-units/host-units-fixture.ts";

after(standInForFile(hostProbes));

const isChairmanWatch = (unit: string) => unit.startsWith("a11ign-chairman-watch.");
/**
 * The chairman listener: a service with no timer, on the same key as the watcher pair.
 *
 * @param unit the installed name of the unit
 */
const isChairmanListen = (unit: string) => unit === "a11ign-chairman-listen.service";
const isChairmanMessaging = (unit: string) => isChairmanWatch(unit) || isChairmanListen(unit);
const WITH_MESSAGING = new Set(["causes", "units", "messaging"]);

test("#2901: the chairman-watch pair and the listener are listed only when the project declares `messaging`, and nothing else moves", () => {
  const without = shippedUnits({ directory: SHIPPED_DIR, declaredKeys: WITHOUT_MESSAGING });
  const withKey = shippedUnits({ directory: SHIPPED_DIR, declaredKeys: WITH_MESSAGING });
  assert.deepEqual(withKey.filter(isChairmanWatch), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"],
    "POSITIVE CONTROL: with the key the pair IS listed, so the absence below is the key's doing and not a pair that never ships");
  assert.deepEqual(without.filter(isChairmanWatch), []);
  assert.deepEqual(withKey.filter(isChairmanListen), ["a11ign-chairman-listen.service"],
    "POSITIVE CONTROL (#2907): with the key the listener's service IS listed too, and it has no timer");
  assert.deepEqual(without.filter(isChairmanListen), []);
  assert.deepEqual(withKey.filter((unit) => !isChairmanMessaging(unit)), without, "the key adds the trio and changes nothing else");
  assert.deepEqual(Object.values(OPTIONAL_UNITS), ["messaging", "messaging", "messaging"], "all three templates are asked for by the one key");
  assert.equal(declaredProjectKeys().has("units"), true, "CONTROL (#3233): the default reads the fixture project's declaration, so the answer below is a reading of it");
  assert.equal(shippedUnits().some(isChairmanMessaging), declaredProjectKeys().has("messaging"),
    "and the project the tool serves gets the trio exactly when its declaration holds the key");
});

test("#2901: `declaredProjectKeys` reads presence, and an unreadable declaration is a throw, never 'none'", () => {
  assert.deepEqual([...declaredProjectKeys("/x", (() => JSON.stringify({ schema: 1, messaging: {} })) as never)].toSorted(compareCodeUnits), ["messaging", "schema"]);
  assert.deepEqual([...declaredProjectKeys("/x", (() => "[]") as never)], []);
  assert.throws(() => declaredProjectKeys("/x", (() => "{ not json") as never), /cannot tell which optional units it asks for/);
  assert.throws(() => declaredProjectKeys("/x", (() => { throw new Error("EACCES"); }) as never), /EACCES/);
});

const nothingInstalled = (declaredKeys: Set<string>) => unitDrift(shippedUnits({ directory: SHIPPED_DIR, declaredKeys }).map((unit) =>
  unitState(unit, { exists: (() => false) as never, systemctl: systemctlStub({ "is-enabled": {}, "is-active": {} }) })));

test("#2901: `host:check` does not report the pair as NOT INSTALLED when `messaging` is absent, and does when it is present", () => {
  const absent = nothingInstalled(WITHOUT_MESSAGING);
  assert.ok(absent.length >= 10, "POSITIVE CONTROL: every other shipped unit IS reported on this empty host, so silence about the pair is not a check that reports nothing");
  assert.deepEqual(absent.filter((finding) => isChairmanWatch(finding.unit)), []);
  assert.deepEqual(nothingInstalled(WITH_MESSAGING).filter((finding) => isChairmanWatch(finding.unit)).map((finding) => finding.problem),
    ["NOT INSTALLED", "NOT INSTALLED"]);
});

const install = (declaredKeys: Set<string>) => {
  const written: string[] = [];
  const calls: string[][] = [];
  hostUnitsInstall({
    declaredKeys, installedDir: "/installed",
    systemctl: ((arguments_: string[]) => { calls.push(arguments_); return ""; }) as never,
    write: ((to: string) => { written.push(basename(to)); }) as never,
    mkdir: (() => undefined) as never,
    out: () => undefined,
  });
  return { written, enabled: calls.filter((call) => call[0] === "enable").map((call) => call[2]) };
};

test("#2901: `host:install` writes and enables the pair only when `messaging` is declared", () => {
  const off = install(WITHOUT_MESSAGING);
  assert.ok(off.written.length >= 10, "POSITIVE CONTROL: the other units are written");
  assert.deepEqual([...off.written, ...off.enabled].filter(isChairmanWatch), []);
  const on = install(WITH_MESSAGING);
  assert.deepEqual(on.written.filter(isChairmanWatch), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"]);
  assert.deepEqual(on.enabled.filter(isChairmanWatch), ["a11ign-chairman-watch.timer"], "`enable --now` on the timer only");
});

test("#2901: an installed pair is an ORPHAN once the key is removed, so deleting the key is the off switch", () => {
  const installed = ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer", "a11ign-worktree-prune.timer"];
  const orphans = (declaredKeys: Set<string>) => orphanedUnits({
    declaredKeys, installedDir: "/installed", readDir: ((directory: string) => (directory === "/installed" ? installed : readdirSync(directory))) as never,
    git: (() => "") as never,
  }).map((finding) => finding.unit);
  assert.deepEqual(orphans(WITHOUT_MESSAGING), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"]);
  assert.deepEqual(orphans(WITH_MESSAGING), [], "CONTROL: declared, the same installed pair is the shipped one and not an orphan");
});

const LISTENER = "a11ign-chairman-listen.service";
const LISTENER_TEMPLATE = "[Unit]\nDescription=stand-in listener\n[Service]\nType=simple\nExecStart=/bin/true\nRestart=on-failure\n[Install]\nWantedBy=default.target\n";
const PRUNE_TIMER = "a11ign-worktree-prune.timer";
const PRUNE_TIMER_TEMPLATE = "[Unit]\nDescription=stand-in timer\n[Timer]\nOnCalendar=daily\n[Install]\nWantedBy=timers.target\n";

function listenerHomeIn(root: string): Parameters<Parameters<typeof withListenerHome>[0]>[0] {
  const shippedDirectory = join(root, "host");
  const installedDirectory = join(root, ".config/systemd/user");
  mkdirSync(shippedDirectory, { recursive: true });
  writeFileSync(join(shippedDirectory, "chairman-listen.service.in"), LISTENER_TEMPLATE);
  writeFileSync(join(shippedDirectory, "worktree-prune.timer.in"), PRUNE_TIMER_TEMPLATE);
  const systemctl = rememberingSystemctl();
  const dependencies = (declaredKeys: Set<string>) => ({ shippedDir: shippedDirectory, installedDir: installedDirectory, declaredKeys, projectUnitsDir: "", systemctl: systemctl.run as never,
    git: (() => "") as never, out: () => undefined });
  return { shippedDir: shippedDirectory, installedDir: installedDirectory, systemctl, deps: dependencies, install: (keys) => hostUnitsInstall(dependencies(keys) as never) };
}

function withListenerHome(body: (home: { shippedDir: string, installedDir: string, install: (keys: Set<string>) => string[],
  deps: (keys: Set<string>) => Record<string, unknown>, systemctl: ReturnType<typeof rememberingSystemctl> }) => void) {
  const root = temporaryDirectory("host-units-3025-");
  try {
    body(listenerHomeIn(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const answers = (members: Set<string>, word: string) => Object.fromEntries([...members].map((member) => [member, word]));

/**
 * A `systemctl` that keeps what `enable` and `disable` did and answers `is-enabled` and `is-active` from it, so "started" is answered afterwards and is not a call count.
 */
function rememberingSystemctl() {
  const calls: string[][] = [];
  const enabled = new Set<string>();
  const active = new Set<string>();
  const enable = (rest: string[]) => {
    const [unit] = rest.slice(-1);
    enabled.add(unit);
    if (rest.includes("--now")) active.add(unit);
    return "";
  };
  const disable = (rest: string[]) => {
    const [unit] = rest.slice(-1);
    enabled.delete(unit);
    if (rest.includes("--now")) active.delete(unit);
    return "";
  };
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const [verb, ...rest] = arguments_;
    if (verb === "enable") return enable(rest);
    if (verb === "disable") return disable(rest);
    if (verb !== "is-enabled" && verb !== "is-active") return "";
    return systemctlStub({ "is-enabled": answers(enabled, "enabled"), "is-active": answers(active, "active") })(arguments_);
  };
  return { run, calls, enabled, active };
}

test("#3025: the listener's template is classified as the tool's and optional on `messaging`, so it is never UNCLASSIFIED", () => {
  assert.ok(TOOL_ENTRIES.includes("chairman-listen.service.in"));
  assert.equal(OPTIONAL_UNITS["chairman-listen.service.in"], "messaging");
  assert.deepEqual(LONG_RUNNING_TEMPLATES, ["chairman-listen.service.in", "otel-receiver.service.in", "event-receiver.service.in", "event-tunnel.service.in", "trace-publish-serve.service.in"]);
  withListenerHome(({ shippedDir }) => {
    assert.deepEqual(unclassifiedEntries({ shippedDir, projectUnitsDir: "" }), []);
    writeFileSync(join(shippedDir, "stray-listener.service.in"), LISTENER_TEMPLATE);
    assert.deepEqual(unclassifiedEntries({ shippedDir, projectUnitsDir: "" }).map((finding) => finding.unit), ["stray-listener.service.in"],
      "POSITIVE CONTROL: the same directory with a file nobody classified IS refused, so the empty list above is a classification and not a check that reads nothing");
  });
});

test("#3025: `host:install` with `messaging` writes the listener and runs `enable --now` on the SERVICE; without it, none of the three happens", () => {
  withListenerHome(({ installedDir, install, systemctl }) => {
    const absent = install(WITHOUT_MESSAGING);
    assert.deepEqual(absent, [PRUNE_TIMER], "POSITIVE CONTROL: the timer next to it IS installed, so the listener's absence is the key's doing");
    assert.equal(existsSync(join(installedDir, LISTENER)), false);
    assert.deepEqual(systemctl.calls.filter((call) => call.includes(LISTENER)), []);
    assert.deepEqual([...systemctl.enabled], [PRUNE_TIMER]);

    const present = install(WITH_MESSAGING);
    assert.deepEqual(present, [LISTENER, PRUNE_TIMER].toSorted(compareCodeUnits));
    assert.equal(readFileSync(join(installedDir, LISTENER), "utf8"), LISTENER_TEMPLATE, "written as the template renders it");
    assert.ok(systemctl.calls.some((call) => call.join(" ") === `enable --now ${LISTENER}`), "`enable --now` on the SERVICE");
    assert.ok(systemctl.calls.filter((call) => call[0] === "enable").every((call) => call[1] === "--now"), "never a bare `enable`");
    assert.ok(systemctl.enabled.has(LISTENER) && systemctl.active.has(LISTENER), "and the fake systemd now says it is enabled and running");
  });
});

test("#3025: `host:check` reads an installed listener that is not enabled, or enabled and not running, as findings in their own words", () => {
  withListenerHome(({ shippedDir, installedDir, install, systemctl, deps }) => {
    const findings = (keys: Set<string>) => unitDrift(shippedUnits({ directory: shippedDir, declaredKeys: keys, projectUnitsDir: "" })
      .map((unit) => unitState(unit, deps(keys) as never))).filter((finding) => finding.unit === LISTENER);
    assert.deepEqual(findings(WITH_MESSAGING).map((finding) => finding.problem), ["NOT INSTALLED"]);
    assert.deepEqual(findings(WITHOUT_MESSAGING), [], "no key: not listed, so not missed");

    install(WITH_MESSAGING);
    assert.deepEqual(findings(WITH_MESSAGING), [], "POSITIVE CONTROL: installed, enabled --now and running is the healthy host, and says nothing");

    systemctl.enabled.delete(LISTENER);
    systemctl.active.delete(LISTENER);
    const [notEnabled] = findings(WITH_MESSAGING);
    assert.equal(notEnabled.problem, "LISTENER NOT ENABLED");
    assert.match(notEnabled.detail, /no clock starts this service/);

    systemctl.enabled.add(LISTENER);
    const [notRunning] = findings(WITH_MESSAGING);
    assert.equal(notRunning.problem, "LISTENER ENABLED BUT NOT RUNNING");
    assert.match(notRunning.detail, /journalctl --user -u a11ign-chairman-listen\.service/, "and it says where the reason is");
    assert.equal(existsSync(join(installedDir, LISTENER)), true);
  });
});

test("#3025: an installed listener is an ORPHAN once the key is removed, and the install removes it AND disables it", () => {
  withListenerHome(({ installedDir, install, systemctl, deps }) => {
    install(WITH_MESSAGING);
    assert.deepEqual(orphanedUnits(deps(WITH_MESSAGING) as never), [], "CONTROL: declared, the installed listener is the shipped one");
    assert.deepEqual(orphanedUnits(deps(WITHOUT_MESSAGING) as never).map((finding) => finding.unit), [LISTENER]);

    install(WITHOUT_MESSAGING);
    assert.equal(existsSync(join(installedDir, LISTENER)), false, "removed");
    assert.ok(systemctl.calls.some((call) => call.join(" ") === `disable --now ${LISTENER}`), "disabled and stopped, not left running on a deleted file");
    assert.equal(systemctl.enabled.has(LISTENER) || systemctl.active.has(LISTENER), false);
    assert.ok(systemctl.enabled.has(PRUNE_TIMER), "and the timer beside it is untouched");
  });
});

test("#2901: the rendered pair holds the properties every other shipped unit is held to, and no secret", () => {
  const service = shippedUnitText("a11ign-chairman-watch.service") ?? "";
  const timer = shippedUnitText("a11ign-chairman-watch.timer") ?? "";
  assert.notEqual(service, "", "the service renders");
  assert.equal(declaredCompileCache(service), "%h/.cache/node-compile-cache");
  assert.match(service, /^Environment=GH_CONFIG_DIR=\/home\/agent\/workers\/gh$/m, "the workers account, never the person's");
  assert.doesNotMatch(service, /^\[Install\]/m, "the timer starts it");
  assert.doesNotMatch(service + timer, /^(Environment|EnvironmentFile)=.*(TOKEN|SECRET|PASSWORD)/im, "no secret is passed in a unit; the program reads the file by reference");
  assert.doesNotMatch(timer, /^Requires=/m, "no install-time start: this unit messages a person");
  assert.match(timer, /^OnCalendar=/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^\[Install\]\s*$/m);
  assert.doesNotMatch(service + timer, /@@/, "every placeholder was rendered");
});
