/**
 * Test support: the migration of `update-cut-short-fixture.ts` run in this process, by the program's own `main`, with `systemctl` answered here as that file's stand-in script answers it. No program is started.
 * A run cannot be killed in this process, so a stop of the unit the update runs in is reported as the SIGTERM the script sends; a run that is to be cut short is a real one.
 * `update-from-own-unit.e2e.test.ts` holds the two stand-ins to each other: one whole run each way, the same calls and the same host.
 */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Said, StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { byText } from "../../lib/text/by-text.ts";
import { main } from "../migration/update-units-program.ts";
import type { OldHost } from "./update-cut-short-fixture.ts";
import type { Ran } from "./update-cut-short-fixture.types.ts";

/** The unit the update runs in, which the stand-in script ends its caller for stopping. */
const OWN_UNIT = "agent-org-auto-update.service";

export const ON_SYSTEMD = { skip: process.platform !== "linux" };
export const RENAMED = ["atomaut-auto-update.service", "atomaut-auto-update.timer", "atomaut-herdr.service", "atomaut-instance.service", "atomaut-ui.service", "atomaut-watchdog.service", "atomaut-watchdog.timer"];

export const assertFinished = (ran: Ran): void => assert.deepEqual([ran.code, ran.signal], [0, null], ran.stderr);

/** What a run leaves on `host`, with what differs between two hosts (the home's path, a time in a name) taken out. */
export function leftOn(host: OldHost) {
  const units = Object.fromEntries(host.unitFiles().map((name) => [name, host.read(join(".config", "systemd", "user", name)).replaceAll(host.home, "HOME")]));
  const folders = [".", ".local/state", ".cache", ".local/bin"].flatMap((directory) => readdirSync(host.at(directory)).filter((name) => name !== "stand-in").map((name) => `${join(directory, name)}${host.isLink(join(directory, name))} ? " (link)" : ""}`));
  return { units, folders: folders.toSorted(byText), active: host.activeUnits(), hostFile: host.read(".atomaut/host.json").replaceAll(host.home, "HOME") };
}

/**
 * Runs the migration an update of `host` runs, in this process, in the environment the real run is given and no other.
 * @param host the host the update is on
 * @param over variables laid over that environment, where `undefined` unsets one
 */
export async function migrateHere(host: OldHost, over: NodeJS.ProcessEnv = {}): Promise<Ran> {
  const killed: string[] = [];
  const environment = { ...unsetAll(), ...host.environment, TMPDIR: process.env.TMPDIR, ...over };
  const run = () => answeringPrograms(serviceManager(host, killed), () => main(["--from", host.from]));
  const { status, stdout, stderr } = await inProcess(run, environment);
  return { code: status, signal: killed[0] ?? null, stdout, stderr };
}

const unsetAll = (): NodeJS.ProcessEnv => Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined]));

/** `systemctl` as the stand-in script on `host` answers it, and the empty `herdr`; a stop of the unit the update runs in is pushed on `killed`. */
function serviceManager(host: OldHost, killed: string[]): StandIn {
  return ({ file, args: arguments_ }) => {
    if (file === "herdr") return {};
    if (file !== "systemctl") return undefined;
    appendFileSync(host.at("stand-in", "calls"), `${arguments_.join(" ")}\n`);
    const said = answered(host, arguments_, killed);
    noteQueueAtStart(host, arguments_);
    return said;
  };
}

function answered(host: OldHost, arguments_: string[], killed: string[]): Said {
  const [, verb] = arguments_;
  const unit = arguments_.at(-1) ?? "";
  const active = host.at("stand-in", "active", unit);
  if (verb === "is-active") return existsSync(active) ? { stdout: "active\n" } : { stdout: "inactive\n", status: 3 };
  if (verb === "start" || verb === "restart") writeFileSync(active, "");
  else if (verb === "stop") stop(active, unit, killed);
  return {};
}

function stop(active: string, unit: string, killed: string[]): void {
  rmSync(active, { force: true });
  if (unit === OWN_UNIT) killed.push("SIGTERM");
}

/** Writes down on `host`, when the call in `arguments_` restarts the instance, whether it finds its queue where it now is. */
function noteQueueAtStart(host: OldHost, arguments_: string[]): void {
  if (arguments_[1] !== "restart" || arguments_.at(-1) !== "atomaut-instance.service") return;
  const found = existsSync(host.at(".local", "state", "atomaut", "tickets", "queue.json"));
  writeFileSync(host.at("stand-in", "queue-at-start"), found ? "found\n" : "missing\n");
}
