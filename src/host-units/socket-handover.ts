/**
 * HOW A SOCKET COMES TO HOLD THE PORT OF A SERVICE THAT ALREADY RUNS (HEY-414). systemd refuses to start a socket whose service is active, so a plain `enable --now` fails on every host that already runs the
 * service. The service is stopped, the socket started, and the service started again. The port is closed once, in that pass; every restart after it keeps the port open.
 */
import { startAfresh } from "./forget-failures.ts";

/** What a handover is given. */
export type HandoverDeps = Readonly<{
  systemctl: (args: string[]) => string;
  out: (line: string) => void;
  /** Whether the pass replaced the socket's text, which a socket that already listens takes only when restarted. */
  changed: boolean;
  /** Whether a service that is installed and not enabled stays so, and its socket with it: the unattended pass's rule, since somebody stopped it. */
  keepStopped: boolean;
  /** The units the pass installed for the first time: nobody has stopped one of those. */
  fresh: readonly string[];
}>;

/** A socket, its service, and which of the two is on as the handover begins. */
type Handover = Readonly<{ socket: string; service: string; listening: boolean; running: boolean }>;

/**
 * Enables `socket` and starts it, around a stop and start of its service. A socket that listens and is unchanged is left alone.
 * @param socket the socket unit's file name
 * @param deps the manager, the output and what the pass knows of the unit
 */
export function handOverSocket(socket: string, deps: HandoverDeps): void {
  const { systemctl, out, changed } = deps;
  const service = socket.replace(/\.socket$/, ".service");
  const listening = isOn(systemctl, "is-active", socket);
  if (listening && !changed) return enableForAPerson(socket, deps);
  if (stoppedBySomebody(service, deps)) return void out(`NOT ENABLED ${socket} -- ${service} is installed and not enabled, so somebody stopped it\n`);
  takePortAndRestore({ socket, service, listening, running: isOn(systemctl, "is-active", service) }, deps);
}

/** A `socket` that listens and is not enabled would not hold its port after a reboot: a person's install enables it through `systemctl`, without a restart, and says so through `out`. `keepStopped` says the pass is not a person's. */
function enableForAPerson(socket: string, { systemctl, out, keepStopped }: HandoverDeps): void {
  if (keepStopped || isOn(systemctl, "is-enabled", socket)) return;
  systemctl(["enable", socket]);
  out(`enabled ${socket}\n`);
}

/** Takes the port for the socket of `handover` through `systemctl`, says so through `out`, and starts a service that was running again whether or not that worked. */
function takePortAndRestore(handover: Handover, { systemctl, out }: HandoverDeps): void {
  try {
    takePortAndSay(handover, { systemctl, out });
  } finally {
    if (handover.running) startAfresh(["start"], handover.service, systemctl);
  }
}

/** Takes the port of `handover` through `systemctl`, and says so through `out`. */
function takePortAndSay(handover: Handover, { systemctl, out }: Pick<HandoverDeps, "systemctl" | "out">): void {
  takePort(handover, systemctl);
  out(`enabled ${handover.socket}, which holds the port of ${handover.service}\n`);
}

/** Through `systemctl`, stops what holds the port and starts `socket`. A `listening` socket is stopped before its `running` `service`, so that no connection starts the service again halfway. */
function takePort({ socket, service, listening, running }: Handover, systemctl: (args: string[]) => string): void {
  if (listening) systemctl(["stop", socket]);
  if (running) systemctl(["stop", service]);
  systemctl(["enable", socket]);
  startAfresh(["restart"], socket, systemctl);
}

function stoppedBySomebody(service: string, { systemctl, keepStopped, fresh }: HandoverDeps): boolean {
  return keepStopped && !fresh.includes(service) && !isOn(systemctl, "is-enabled", service);
}

/** The words `systemctl` answers for a unit that is on: `activating` is the wait before a restart, which the stop must end too. */
const ON: Readonly<Record<string, readonly string[]>> = { "is-active": ["active", "activating"], "is-enabled": ["enabled"] };

/**
 * Whether `systemctl` says `unit` is on. It exits non-zero for every other answer, with the word on stdout, so a throw is read by that word.
 * @param systemctl the manager
 * @param verb the question
 * @param unit the unit's file name
 */
function isOn(systemctl: (args: string[]) => string, verb: "is-active" | "is-enabled", unit: string): boolean {
  try {
    return ON[verb].includes(systemctl([verb, unit]).trim());
  } catch (error) {
    return ON[verb].includes(String((error as { stdout?: unknown }).stdout ?? "").trim());
  }
}
