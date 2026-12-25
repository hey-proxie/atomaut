// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fake manager held in memory; nothing is spawned
/**
 * The fake manager of the handover's tests: it remembers what it was told, and refuses what systemd refuses.
 */
import { handOverSocket, type HandoverDeps } from "./socket-handover.ts";

export const SOCKET = "p-event-receiver.socket";
export const SERVICE = "p-event-receiver.service";

type Units = { enabled: Set<string>; active: Set<string> };

type Start = { enabled?: string[]; active?: string[]; failing?: string };

/** A manager that begins with `enabled` and `active` units and fails the command `failing`. Like systemd, it refuses to start a socket whose service is active. */
export function manager({ enabled = [], active = [], failing = "" }: Start) {
  const units: Units = { enabled: new Set(enabled), active: new Set(active) };
  const changes: string[] = [];
  const said: string[] = [];
  const systemctl = (args: string[]): string => answered(args, units) ?? changed(args, { units, changes, failing });
  const hand = (over: Partial<HandoverDeps> = {}) => handOverSocket(SOCKET, { systemctl, out: (line) => { said.push(line); }, changed: false, keepStopped: true, fresh: [SOCKET], ...over });
  return { units, changes, said, hand, systemctl };
}

/** What the manager says of a `verb` on `unit` that only reads `units` or forgets a failure, or null for a command that changes something. */
function answered([verb, unit]: string[], units: Units): string | null {
  if (verb === "is-enabled") return word(units.enabled.has(unit) ? "enabled" : "disabled");
  if (verb === "is-active") return word(units.active.has(unit) ? "active" : "inactive");
  return verb === "reset-failed" ? "" : null;
}

/** `systemctl` exits non-zero for the "no" answers, with the `said` word on stdout. */
function word(said: string): string {
  if (said === "enabled" || said === "active") return `${said}\n`;
  throw Object.assign(new Error("exit 3"), { stdout: `${said}\n` });
}

/** Records the command `args` in `changes`, fails it when it is `failing`, and applies it to `units`. */
function changed(args: string[], { units, changes, failing }: { units: Units; changes: string[]; failing: string }): string {
  changes.push(args.join(" "));
  if (args.join(" ") === failing) throw new Error("the manager said no");
  apply(args, units);
  return "";
}

function apply([verb, ...rest]: string[], units: Units): void {
  const unit = rest.at(-1)!;
  if (verb === "enable") units.enabled.add(unit);
  if (verb === "stop") units.active.delete(unit);
  if (verb === "start" || verb === "restart" || rest[0] === "--now") begin(unit, units);
}

function begin(unit: string, units: Units): void {
  if (unit === SOCKET && units.active.has(SERVICE)) throw new Error("Socket service already active, refusing");
  units.active.add(unit);
}
