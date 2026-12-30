/**
 * HOW A SOCKET COMES TO HOLD THE PORT OF A SERVICE THAT ALREADY RUNS (HEY-414). systemd refuses to start a socket whose service is active, so a plain `enable --now` fails on every host that already runs the
 * service. The service is stopped, the socket started, and the service started again. The port is closed once, in that pass; every restart after it keeps the port open.
 */
import { ask } from "../host-drift-findings-and-notes/systemd-unit-state.ts";
import { startAfresh } from "./forget-failures.ts";
import type { Handover, HandoverDependencies, TakenPortSeams } from "./socket-handover.types.ts";
import type { SystemctlCall } from "./unit-startup-and-undo.types.ts";

/**
 * Enables `socket` and starts it, around a stop and start of its service. A socket that listens and is unchanged is left alone.
 * @param socket the socket unit's file name
 * @param dependencies the manager, the output and what the pass knows of the unit
 */
export function handOverSocket(socket: string, dependencies: HandoverDependencies): void {
  const { systemctl, out, changed } = dependencies;
  const service = socket.replace(/\.socket$/, ".service");
  const isListening = isOn(systemctl, "is-active", socket);
  if (isListening && !changed) return;
  if (stoppedBySomebody(service, dependencies)) return void out(`NOT ENABLED ${socket} -- ${service} is installed and not enabled, so somebody stopped it\n`);
  takePortAndRestore({ socket, service, listening: isListening, running: isOn(systemctl, "is-active", service) }, dependencies);
}

/** Takes the port for the socket of `handover` through `systemctl`, says so through `out`, and starts a service that was running again whether or not that worked. */
function takePortAndRestore(handover: Handover, { systemctl, out }: HandoverDependencies): void {
  try {
    takePortAndSay(handover, { systemctl, out });
  } finally {
    if (handover.running) startAfresh(["start"], handover.service, systemctl);
  }
}

/** Takes the port of `handover` through `systemctl`, and says so through `out`. */
function takePortAndSay(handover: Handover, { systemctl, out }: TakenPortSeams): void {
  takePort(handover, systemctl);
  out(`enabled ${handover.socket}, which holds the port of ${handover.service}\n`);
}

/** Through `systemctl`, stops what holds the port and starts `socket`. A `listening` socket is stopped before its `running` `service`, so that no connection starts the service again halfway. */
function takePort({ socket, service, listening, running }: Handover, systemctl: SystemctlCall): void {
  if (listening) systemctl(["stop", socket]);
  if (running) systemctl(["stop", service]);
  systemctl(["enable", socket]);
  startAfresh(["restart"], socket, systemctl);
}

function stoppedBySomebody(service: string, { systemctl, keepStopped, fresh }: HandoverDependencies): boolean {
  return keepStopped && !fresh.includes(service) && !isOn(systemctl, "is-enabled", service);
}

/** The words `systemctl` answers for a unit that is on: `activating` is the wait before a restart, which the stop must end too. */
const ON: Readonly<Record<string, readonly string[]>> = { "is-active": ["active", "activating"], "is-enabled": ["enabled"] };

/**
 * Whether `systemctl` says `unit` is on, by the word it answers (`ask`).
 * @param systemctl the manager
 * @param verb the question
 * @param unit the unit's file name
 */
function isOn(systemctl: SystemctlCall, verb: "is-active" | "is-enabled", unit: string): boolean {
  return ON[verb].includes(ask(systemctl, verb, unit) ?? "");
}
