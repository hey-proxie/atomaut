/**
 * A failed unit as an item of `needs_attention` (HEY-330): what a board knows of it, and the words. One unit is one item for as long as it is failed.
 * @module
 */
import { secretPatterns } from "../../monitoring/journal.ts";
import type { SecretPattern } from "../../monitoring/journal.types.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";

/** The terminal's unit, the one whose port's holder is looked for. */
export const TERMINAL_UNIT = "atomaut-terminal.service";

/**
 * A failed unit, as a board finds it and as it travels to another board. `port` is there when something holds the unit's port; then `holder` and `pid` say a service of this user (both), this user's process
 * outside any service (`pid`), a service no command of this user ends (`holder`), or a process that cannot be seen (neither). `timer` says a timer runs the unit.
 */
export type DownUnit = Readonly<{ unit: string; since: number | null; timer?: true; port?: number; holder?: string; pid?: number }>;

/** The newest line the unit's own process wrote, or why there is none to quote. */
export type LastLine = Readonly<{ text: string }> | "secret" | "none" | "unread";

const LINE_CHARS = 200;
/** The services that run far more than whatever listens inside them (every pane, the board): only the holding process is ended, never the service. */
const SHARED_SERVICE = /^((atomaut|agent-org)-(herdr|instance)|tmux)\.service$/;

const matches = (line: string, { regex, ignoreCase }: SecretPattern): boolean => new RegExp(regex, ignoreCase ? "i" : "").test(line);

/** `output`'s last line as it may be shown: cut short, and left out whole when it may hold a secret. PURE. */
export function lastLineOf(output: string): LastLine {
  const line = output.split("\n").map((each) => each.trim()).findLast((each) => each !== "");
  if (line === undefined) return "none";
  if (secretPatterns().some((pattern) => matches(line, pattern))) return "secret";
  return { text: line.length <= LINE_CHARS ? line : `${line.slice(0, LINE_CHARS)}…` };
}

/** The start of the `target` of every item of a failed unit of `host`, or of any host. */
export const downTarget = (host?: string): string => (host === undefined ? "unit-down " : `unit-down ${host} `);

/** What an item is made of: the host, the unit, its last line, and, for a host that has been silent, when it last said so. */
export type Found = Readonly<{ host: string; down: DownUnit; last: LastLine; saidAt?: number }>;

/** The item of the one failed unit `found`. PURE. */
export function downItem(found: Found): BoardSignal {
  const { host, down, last, saidAt } = found;
  const said = saidAt === undefined ? "" : ` (as ${host} last said at ${new Date(saidAt).toISOString().slice(11, 16)}Z)`;
  const next = down.timer === true ? "until its timer's next run" : "and nothing will start it again";
  const reason = `${down.unit} on ${host} is failed ${next}; ${lineWords(last)}${holderWords(down)}${said}`;
  return { kind: "failure-repeats", key: null, since: down.since, target: `${downTarget(host)}${down.unit}`, reason, act: actWords(host, down) };
}

const UNQUOTED: Readonly<Record<Exclude<LastLine, object>, string>> = {
  secret: "its last line may hold a secret: read it on the host",
  none: "it wrote no line of its own",
  unread: "its last line could not be read: read it on the host",
};

const lineWords = (last: LastLine): string => (typeof last === "string" ? UNQUOTED[last] : `its last line: "${last.text}"`);

function holderWords({ port, holder, pid }: DownUnit): string {
  if (port === undefined) return "";
  const held = `; port ${port} is held by`;
  if (holder !== undefined) return `${held} ${holder}${pid === undefined ? ", which no command of this user hands over" : ` (pid ${pid})`}`;
  if (pid !== undefined) return `${held} pid ${pid}, outside any service`;
  return `${held} a process that cannot be seen (another user's, perhaps), so no command hands the port over`;
}

function actWords(host: string, down: DownUnit): string {
  const found = handOver(down);
  if (found !== null) return `ask the person first, since this ends ${found.ends}: on ${host}: ${found.command}`;
  const { unit, timer } = down;
  if (timer === true) return timedWords(host, unit);
  return `on ${host}: journalctl --user -u ${unit} -n 50, mend what it says, then systemctl --user reset-failed ${unit} && systemctl --user start ${unit}; or systemctl --user disable ${unit} if it is not wanted`;
}

/** What to do on `host` about the `unit` a timer runs: never to start it, since its timer picks when it may run (the drained reboot). */
const timedWords = (host: string, unit: string): string =>
  `on ${host}: journalctl --user -u ${unit} -n 50, mend what it says, then systemctl --user reset-failed ${unit} and leave its timer to run it; or systemctl --user disable --now ${unit.replace(/\.service$/, ".timer")} && systemctl --user reset-failed ${unit} if it is not wanted`;

/** The command that hands the terminal's port over, and what it ends; null when `down` gives none. */
function handOver(down: DownUnit): Readonly<{ ends: string; command: string }> | null {
  const { port, holder, pid } = down;
  if (port === undefined || pid === undefined) return null;
  const isProcessAlone = holder === undefined || SHARED_SERVICE.test(holder);
  const [ends, stop] = isProcessAlone ? [`pid ${pid}`, `kill ${pid}`] : [holder, `systemctl --user disable --now ${holder}`];
  return { ends, command: `${stop} && atomaut start terminal` };
}
