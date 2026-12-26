// @ts-check
/** How a ticket process is said in words (HEY-261): in `atomaut process list`, in a brief and to a run. PURE, but for the clock it is given. */
import { redact } from "../../messaging/ledger/ledger.ts";
import { isLiveStatus } from "./record.ts";
import type { ProcessRecord } from "./record.types.ts";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const LINE_MAX = 200;
/** A shorter value of a variable, `1` or `true`, is no secret, and taking it out would spoil the line. */
const SECRET_MIN = 8;

/** `line` as it may be typed into a terminal: no control characters, and cut to a short line. */
export const printable = (line: string): string => line.replaceAll(/\p{Cc}/gu, " ").trim().slice(0, LINE_MAX);

/** What of `secrets` may stand in one line: each of their own lines, the longest first, so that one inside another does not leave the rest of that other. */
const secretLines = (secrets: readonly string[]): string[] =>
  secrets.flatMap((secret) => secret.split(/[\r\n]+/)).filter((each) => each.length >= SECRET_MIN).toSorted((a, b) => b.length - a.length);

/** What is recorded of an exit of 0 whose command last wrote `line` to stderr (HEY-387). `secrets`, the values of the variables `--env` named, and every token-shaped string are taken out, because the detail is copied to the run's Timeline and into briefs. */
export function cleanExitDetail(line: string, secrets: readonly string[] = []): string {
  let unnamed = line;
  for (const secret of secretLines(secrets)) unnamed = unnamed.replaceAll(secret, "<redacted>");
  const said = printable(redact(unnamed));
  return said === "" ? "exit 0" : `exit 0, last line on stderr: "${said}"`;
}

/** The `ports` of a process: `port 8080`, `ports 8080, 8081`, or nothing. */
export const portsText = (ports: readonly number[]): string => (ports.length === 0 ? "" : `port${ports.length === 1 ? "" : "s"} ${ports.join(", ")}`);

/** The `parts` that say something, with commas between. */
export const listed = (...parts: readonly string[]): string => parts.filter((part) => part !== "").join(", ");

/** One process on a line at `now`, from its `spec` and `state`: its name, how it is (`status`), why, its ports, and the time left while it lives. */
export function recordLine({ spec, state }: ProcessRecord, status: string, now: number): string {
  const left = isLiveStatus(state.status) && status === state.status ? `${hoursAndMinutes(spec.deadline - now)} left` : "";
  return `${spec.name}: ${listed(status, state.detail, portsText(spec.ports), left)}`;
}

/** `ms` as hours and minutes, rounded down: `5h 12m`, `12m`, and `under a minute`. */
export function hoursAndMinutes(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  return hours === 0 ? `${minutes}m` : `${hours}h ${minutes % MINUTES_PER_HOUR}m`;
}

/** The end the board logged as its `note` of the start that `state` is of, which the state does not say, or null. PURE. */
export function boardsEnd({ state, note }: ProcessRecord): string | null {
  if (note?.begun !== state.begun) return null;
  if (note.step === "ticket-ended") return "stopped when the ticket ended";
  return note.step === "lost" ? "lost" : null;
}
