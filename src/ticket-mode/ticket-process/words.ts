// @ts-check
/** How a ticket process is said in words (HEY-261): in `atomaut process list`, in a brief and to a run. PURE, but for the clock it is given. */
import { isLiveStatus, type ProcessRecord } from "./record.ts";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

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
