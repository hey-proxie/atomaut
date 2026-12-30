/**
 * The failed units and repeated errors of journal lines, added one at a time (HEY-321), in the store's order and limits. A line with a secret is dropped before anything else reads it.
 * @module
 */
import { ERRORS_SHOWN, FAILED_UNITS_SHOWN } from "../../ticket-mode/failure-alerts/errors.ts";
import type { ErrorsAsk, ErrorsRead, FailedUnit, RepeatedError } from "../../ticket-mode/failure-alerts/errors.types.ts";
import { isSecretMatch, secretPatterns, UNIT_FIELDS } from "../journal.ts";
import { compiledPatterns, messageOf } from "../scan-program.ts";
import { KILL_WINDOW_MS, kindOf, memoryKillOf, shapeOf, terminalEventOf } from "./rules.ts";
import type { MemoryKill, TerminalEvent } from "./rules.types.ts";
import type { Clock, Counted, DuePredicate, NamedCgroup, TallyLine } from "./tally.types.ts";

/** The journal fields a line is read from. */
export const JOURNAL_FIELDS = ["MESSAGE", "MESSAGE_ID", "PRIORITY", "_HOSTNAME", ...UNIT_FIELDS] as const;

/** The most of one line that is kept, so that the answer stays small whatever a unit writes. */
const KEPT_CHARS = 2000;

/** How long a terminal's failed episode has to recover before it counts as an error, as Vector's `terminal_episodes` waits. */
const RECOVERY_MS = 60_000;
/** What the error says of such a failure, before its own line, as `vector.yaml.in` writes it. */
export const UNRECOVERED = "machine.local.failed with no recovery within a minute: ";

export class JournalTally {
  private readonly ask: ErrorsAsk;
  private readonly host: string;
  private readonly secrets = compiledPatterns(secretPatterns());
  private readonly units = new Map<string, Counted<FailedUnit>>();
  private readonly errors = new Map<string, Counted<RepeatedError>>();

  private readonly now: Clock;
  /** The first failure of each terminal episode that may yet recover. */
  private readonly episodes = new Map<string, TallyLine>();

  /** The cgroup the kernel last named, by host. */
  private readonly named = new Map<string, NamedCgroup>();

  /** A tally of what `ask` names, on the host called `host`, at the time `now` says. */
  constructor(ask: ErrorsAsk, host: string, now: Clock = Date.now) {
    this.ask = ask;
    this.host = host;
    this.now = now;
  }

  /** Adds one `journalctl -o json` line, given as `json`. THROWS, without quoting it, for one that is not JSON. */
  add(json: string): void {
    const entry = entryOf(json);
    const message = messageOf(entry.MESSAGE);
    if (this.secrets.some(([, secret]) => isSecretMatch(secret, message))) return;
    const shaped = shapeOf(entry, message);
    const host = typeof entry._HOSTNAME === "string" ? entry._HOSTNAME : this.host;
    if (!this.isAsked(shaped.unit, host)) return;
    const line = { ...shaped, host, message, atMs: Number(entry.__REALTIME_TIMESTAMP) / 1000 };
    if (line.event === "failed" || line.event === "restart") this.countUnit(line);
    this.judge(line);
  }

  read(): ErrorsRead {
    this.countUnrecovered((line) => this.now() - line.atMs >= RECOVERY_MS);
    const failedUnits = this.units.values().toArray().toSorted((one, two) => two.failed - one.failed || two.restarts - one.restarts).slice(0, FAILED_UNITS_SHOWN);
    const errors = this.errors.values().toArray().toSorted((one, two) => two.total - one.total).slice(0, ERRORS_SHOWN);
    return { since: this.ask.sinceMs, ownHost: this.host, failedUnits, errors };
  }

  /** Whether a line of `unit` on `host` is one the ask names, as the store's filter has it. */
  private isAsked(unit: string, host: string): boolean {
    return (this.ask.unit === undefined || unit === this.ask.unit) && (this.ask.host === undefined || host === this.ask.host);
  }

  /** Counts `line` when it is an error, holds it when it is one event of a terminal's episode, and judges a memory kill with the line that named its cgroup. */
  private judge(line: TallyLine): void {
    const kill = memoryKillOf(line.unit, line.message);
    if (kill !== null) this.addKill(line, kill);
    if (line.level === "error") return this.countError(line);
    const terminal = terminalEventOf(line.unit, line.message);
    if (terminal !== null) this.addEpisode(line, terminal);
  }

  /** Notes the cgroup `line` names, as `kill` says, or counts its kill once unless the cgroup named just before it was one break-check stopped on purpose. */
  private addKill(line: TallyLine, kill: MemoryKill): void {
    if (kill.kind === "named") return void this.named.set(line.host, { atMs: line.atMs, isDone: kill.isOnPurpose });
    const named = this.named.get(line.host);
    const isOfNamed = named !== undefined && line.atMs - named.atMs < KILL_WINDOW_MS;
    if (isOfNamed && named.isDone) return;
    if (isOfNamed) this.named.set(line.host, { atMs: named.atMs, isDone: true });
    this.countError(line);
  }

  /** Keeps the failure `line` of `episode` until an event that says it `recovered` takes it away; one a minute old has had its chance, and is counted. */
  private addEpisode(line: TallyLine, { episode, recovered }: TerminalEvent): void {
    const key = JSON.stringify([line.host, line.unit, episode]);
    this.countUnrecovered((held) => line.atMs - held.atMs >= RECOVERY_MS);
    if (recovered) this.episodes.delete(key);
    else if (!this.episodes.has(key)) this.episodes.set(key, line);
  }

  /** Counts, and forgets, each held failure that `isDue`. */
  private countUnrecovered(isDue: DuePredicate): void {
    const due = this.episodes.entries().filter(([, held]) => isDue(held)).toArray();
    for (const [key, line] of due) {
      this.episodes.delete(key);
      this.countError({ ...line, message: `${UNRECOVERED}${line.message}` });
    }
  }

  private countUnit({ host, unit, event, atMs }: TallyLine): void {
    const key = JSON.stringify([host, unit]);
    const row = this.units.get(key) ?? { host, unit, failed: 0, restarts: 0, last: "" };
    if (event === "failed") row.failed += 1;
    else row.restarts += 1;
    const at = new Date(atMs).toISOString();
    if (at > row.last) row.last = at;
    this.units.set(key, row);
  }

  private countError({ host, unit, message }: TallyLine): void {
    const kind = kindOf(message).slice(0, KEPT_CHARS);
    const key = JSON.stringify([host, unit, kind]);
    const row = this.errors.get(key) ?? { host, unit, kind, total: 0, example: message.slice(0, KEPT_CHARS) };
    row.total += 1;
    this.errors.set(key, row);
  }
}

/** The record `json` holds. The parser's own message would quote the line, which has not been checked for secrets. */
function entryOf(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error("journalctl wrote a line that is not JSON");
  }
}
