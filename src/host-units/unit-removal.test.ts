/**
 * Every directory is a temp one this file builds, and `systemctl` is a function that remembers what it was told.
 *
 * HEY-296: A HOST GETS ONLY THE UNITS ITS MODE USES, AND THE INSTALL REMOVES THE REST. On ai-server, which serves tickets only, the org's units were installed and failed at every run, and the
 * update's install never removed one.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// requires: history
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { hostUnitsUpkeep } from "../host-units.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const PREFIX = "a11ign-";
const UNITS = { prefix: PREFIX, boardReportWorkflow: "board-report.yml", own: [] as string[] };
const unit = (name: string) => `${PREFIX}${name}`;
const TICKET_UNITS = ["chairman-listen.service", "compile-cache-prune.service", "compile-cache-prune.timer", "crash-recover.service", "kernel-reboot.service", "kernel-reboot.timer", "tmp-ageout.service", "tmp-ageout.timer", "tmp-prune.service", "tmp-prune.timer", "worktree-prune.service", "worktree-prune.timer"].map(unit);

const hostWith = (extra: Record<string, unknown>) => {
  const base = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
  return parseHostConfig(JSON.stringify({ ...base, ...extra }), "unit-removal test host.json");
};

/** An installed tunnel on a host that asks for a funnel, whose exposure the install resolves as `exposure`. */
function installedTunnel() {
  const host = installedOrgHost();
  writeFileSync(join(host.installedDir, unit("event-tunnel.service")), "[Service]\n");
  const on = (exposure: string) => {
    const dependencies = host.deps("org");
    hostUnitsUpkeep({ ...dependencies, host: { ...dependencies.host, events: { source: "poll", tunnel: "tailscale-funnel", publicUrl: "https://agents.example/events", receiver: { port: 8765, secretPath: "/x/secret", tunnel: "tailscale" } } as never }, exposureProvider: () => exposure });
  };
  return { ...host, on };
}

/** A host whose installed directory holds every unit an org host gets, and a `systemctl` that remembers what it was told and refuses to disable `failing`. */
function installedOrgHost({ failing = "" } = {}) {
  const installedDirectory = join(temporaryDirectory("unit-removal-"), "systemd/user");
  mkdirSync(installedDirectory, { recursive: true });
  const calls: string[] = [];
  const said: string[] = [];
  let refused = failing;
  const systemctl = (commandArguments: string[]) => {
    calls.push(commandArguments.join(" "));
    if (refused !== "" && commandArguments[0] === "disable" && commandArguments.includes(refused)) throw new Error("the manager said no");
    return "";
  };
  const dependencies = (mode: "org" | "tickets") => ({ installedDir: installedDirectory, systemctl, out: (line: string) => { said.push(line); }, host: hostWith({ mode }), units: UNITS, projectUnitsDir: "", declaredKeys: new Set(["messaging"]), git: () => "" });
  hostUnitsUpkeep(dependencies("org"));
  calls.length = 0;
  said.length = 0;
  const names = () => readdirSync(installedDirectory).filter((name) => !name.includes(".bak-")).toSorted((a, b) => a.localeCompare(b));
  const readText = (file: string) => readFileSync(join(installedDirectory, file), "utf8");
  const keptOf = (name: string) => readdirSync(installedDirectory).filter((file) => file.startsWith(`${name}.bak-`)).map(readText);
  return { installedDir: installedDirectory, calls, said, names, keptOf, deps: dependencies, allow: () => { refused = ""; }, upkeep: () => hostUnitsUpkeep(dependencies("tickets")) };
}

test("HEY-296: on a tickets host one update leaves only the units the mode uses, and a second changes nothing", () => {
  const host = installedOrgHost();
  const before = host.names();
  assert.ok(before.includes(unit("trace-publish.timer")) && before.includes(unit("trace-publish-serve.service")), "POSITIVE CONTROL: the org's units are installed");

  host.upkeep();

  assert.deepEqual(host.names(), TICKET_UNITS);
  assert.ok(host.calls.includes(`disable --now ${unit("trace-publish.timer")}`), "a timer is disabled and stopped");
  assert.ok(host.calls.includes(`disable --now ${unit("otel-receiver.service")}`), "and a long-running service");
  assert.ok(host.calls.includes(`stop ${unit("trace-publish.service")}`), "a oneshot is stopped");
  assert.ok(host.calls.includes(`reset-failed ${unit("trace-ingest.service")}`));
  assert.equal(host.calls.filter((call) => call === "daemon-reload").length, 1);
  assert.ok(host.calls.indexOf(`disable --now ${unit("trace-publish.timer")}`) < host.calls.indexOf(`stop ${unit("trace-publish.service")}`), "the timer goes before its service");
  assert.ok(host.said.some((line) => line.startsWith(`REMOVED ${unit("trace-publish.timer")}: this host's mode is \`tickets\``)));

  host.calls.length = 0;
  host.said.length = 0;
  host.upkeep();
  assert.deepEqual([host.calls, host.said, host.names()], [[], [], TICKET_UNITS]);
});

test("HEY-296: on an org host nothing is removed", () => {
  const host = installedOrgHost();
  const before = host.names();
  hostUnitsUpkeep(host.deps("org"));
  assert.deepEqual([host.names(), host.calls], [before, []]);
});

/** The units an older release installed for row mode, which the tool ships no longer. */
const RETIRED = ["shadow-window.service", "shadow-window.timer", "work-tick.service", "work-tick.timer"].map(unit);

/**
 * One update of a host that an older release left the retired units on, and a second one after it.
 * @param mode the mode the host runs in
 */
function assertRetiredUnitsGo(mode: "org" | "tickets") {
  const host = installedOrgHost();
  hostUnitsUpkeep(host.deps(mode));
  const current = host.names();
  for (const name of RETIRED) writeFileSync(join(host.installedDir, name), "[Unit]\n");
  host.calls.length = 0;
  host.said.length = 0;

  hostUnitsUpkeep(host.deps(mode));

  assert.deepEqual(host.names(), current, `${mode}: only the retired units went`);
  const timerStopped = host.calls.indexOf(`disable --now ${unit("work-tick.timer")}`);
  assert.ok(timerStopped !== -1 && timerStopped < host.calls.indexOf(`stop ${unit("work-tick.service")}`), "the timer goes before its service");
  assert.ok(host.said.some((line) => line.startsWith(`REMOVED ${unit("work-tick.timer")}: the tool no longer ships it`)));

  host.calls.length = 0;
  hostUnitsUpkeep(host.deps(mode));
  assert.deepEqual(host.calls, [], `${mode}: a second update changes nothing`);
}

test("an update removes the units of a retired template on an org host and on a tickets host, the timers first, and says why once", () => {
  assertRetiredUnitsGo("org");
  assertRetiredUnitsGo("tickets");
});

test("a retired name the project keeps as its own unit stays", () => {
  const host = installedOrgHost();
  const projectUnitsDirectory = temporaryDirectory("unit-removal-project-");
  writeFileSync(join(projectUnitsDirectory, unit("work-tick.timer")), "[Timer]\n");
  hostUnitsUpkeep({ ...host.deps("org"), projectUnitsDir: projectUnitsDirectory, units: { ...UNITS, own: [unit("work-tick.timer")] } });
  assert.ok(host.names().includes(unit("work-tick.timer")));
});

test("HEY-296: a masked unit, a name the tool does not ship and a drop-in folder are left, and a text edited by hand is kept", () => {
  const host = installedOrgHost();
  const masked = join(host.installedDir, unit("chairman-watch.timer"));
  rmSync(masked);
  symlinkSync("/dev/null", masked);
  writeFileSync(join(host.installedDir, unit("trace-publish.service")), "[Service]\n# edited by hand\n");
  writeFileSync(join(host.installedDir, unit("fleet-nightly.timer")), "[Timer]\n");
  mkdirSync(join(host.installedDir, `${unit("trace-publish.service")}.d`));

  host.upkeep();

  assert.ok(lstatSync(masked).isSymbolicLink(), "the masked unit is still masked");
  const fleetTimer = unit("fleet-nightly.timer");
  assert.ok(existsSync(join(host.installedDir, fleetTimer)), "a name the tool does not ship stays");
  const tracePublishDropIns = `${unit("trace-publish.service")}.d`;
  assert.ok(existsSync(join(host.installedDir, tracePublishDropIns)), "the drop-in folder stays");
  assert.ok(!host.names().includes(unit("trace-publish.service")), "the unit edited by hand was removed");
  assert.deepEqual(host.keptOf(unit("trace-publish.service")), ["[Service]\n# edited by hand\n"]);
});

test("HEY-296: a unit that cannot be stopped keeps its file and is said, the others still go, and the next update tries again", () => {
  const host = installedOrgHost({ failing: unit("trace-publish.timer") });

  assert.throws(host.upkeep, new RegExp(`COULD NOT REMOVE ${unit("trace-publish.timer")}: the manager said no`));
  assert.ok(host.names().includes(unit("trace-publish.timer")), "the file is still there");
  assert.ok(!host.names().includes(unit("trace-ingest.timer")), "the next one was removed");

  host.allow();
  host.upkeep();
  assert.deepEqual(host.names(), TICKET_UNITS);
});

test("HEY-296: a project's own unit is left, even under a name the tool also ships", () => {
  const host = installedOrgHost();
  const projectUnitsDirectory = temporaryDirectory("unit-removal-project-");
  writeFileSync(join(projectUnitsDirectory, unit("trace-publish.timer")), "[Timer]\n");

  hostUnitsUpkeep({ ...host.deps("tickets"), projectUnitsDir: projectUnitsDirectory, units: { ...UNITS, own: [unit("trace-publish.timer")] } });

  assert.ok(host.names().includes(unit("trace-publish.timer")), "the project's unit stays");
  assert.ok(!host.names().includes(unit("trace-ingest.timer")), "POSITIVE CONTROL: the tool's own are removed");
});

test("HEY-340: an installed tunnel is stopped and removed on a local exposure, and said once", () => {
  const host = installedTunnel();

  host.on("local");

  assert.ok(!host.names().includes(unit("event-tunnel.service")));
  assert.ok(host.calls.includes(`disable --now ${unit("event-tunnel.service")}`));
  assert.ok(host.said.some((line) => line.startsWith(`REMOVED ${unit("event-tunnel.service")}: this host's exposure is \`local\``)), host.said.join(""));

  host.calls.length = 0;
  host.said.length = 0;
  host.on("local");
  assert.deepEqual([host.calls.filter((call) => call.includes("event-tunnel")), host.said.filter((line) => line.includes("event-tunnel"))], [[], []]);
});

test("HEY-340: on an internet exposure the installed tunnel is kept", () => {
  const host = installedTunnel();

  host.on("tailscale");

  assert.ok(host.names().includes(unit("event-tunnel.service")));
  assert.ok(!host.calls.includes(`disable --now ${unit("event-tunnel.service")}`));
});

test("HEY-414: an installed receiver socket a host is not shipped is removed before its service", () => {
  const host = installedOrgHost();
  writeFileSync(join(host.installedDir, unit("event-receiver.service")), "[Service]\n");
  writeFileSync(join(host.installedDir, unit("event-receiver.socket")), "[Socket]\n");

  host.upkeep();

  const removed = host.calls.filter((call) => call.startsWith("disable --now") && call.includes("event-receiver"));
  assert.deepEqual(removed, [`disable --now ${unit("event-receiver.socket")}`, `disable --now ${unit("event-receiver.service")}`]);
  assert.equal(host.names().some((name) => name.includes("event-receiver")), false);
});
