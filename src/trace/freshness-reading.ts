/**
 * The freshness reading as a type and as the words it is told in: the one line `trace -- --freshness` prints, and the comment and order an incident sends, with the window the reading counts against.
 */
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { Deferral } from "./freshness-run.ts";
import { INCIDENT_ROW } from "./freshness-effects.ts";
import { QUIET_MS } from "./store.ts";

/** A message the ingest is owed a turn for: a turn-producing line of the transcript `transcript` (the key the store's turn carries) at `at`. */
export type Owed = { transcript: string; at: number };

export type Freshness = { newestTurnAt: number | null; ageMs: number | null; working: boolean; unmet: Owed[]; stale: boolean };

/** The chairman's number: how old a message may be, and still be the one a `turn` is owed for, and how recent a transcript's newest message must be to count as working. */
export const STALE_AFTER_MS = 10 * 60 * 1000;

export const MS_PER_MINUTE = 60 * 1000;

const MINUTES_PER_HOUR = 60;

/** `prompt:session` records an order under the `Class:` line it carries; this is the chairman's class for the outage. */
export const INCIDENT_CLASS = "metrics-outage";

const minutesOf = (ms: number) => Math.floor(ms / MS_PER_MINUTE);

const howLong = (ms: number) => (minutesOf(ms) >= MINUTES_PER_HOUR ? `${Math.floor(minutesOf(ms) / MINUTES_PER_HOUR)}h ${minutesOf(ms) % MINUTES_PER_HOUR}m` : `${minutesOf(ms)}m`);

/** What an incident says of the `deferral` of an ingest that has been put off; nothing for one that has not. */
const deferralNote = (deferral?: Deferral): string => (deferral === undefined ? "" : ` The ingest has been put off since ${new Date(deferral.since).toISOString()}: ${deferral.reason}.`);

/** The order to the owning seat on the `reading` of a store stale `since`, with any `deferral`, whose `Class:` line is the one `prompt:session` records it under. */
export function incidentOrder(reading: Freshness, since: number, deferral?: Deferral): string {
  return `Class: ${INCIDENT_CLASS}\n\n`
    + `The trace store has stopped being written (stale since ${new Date(since).toISOString()}). ${freshnessLine(reading)}.${deferralNote(deferral)}\n\n`
    + `It is yours as the owning seat (chairman, ${homeProjectDeclaration().tracker[0].repo}#4437: "restore ingest and backfill"). Read \`journalctl --user -u a11ign-trace-ingest.service -n 50\` for why the ingest is not landing turns, `
    + `and say what you found on #${INCIDENT_ROW}. You are told once for this episode; the unit stays quiet until the store has recovered and gone stale again.`;
}

/** The comment on the standing row on the `reading` of a store stale `since`, with any `deferral`: a marker line first, so a reader can find the episode, then what to look at. */
export function incidentComment(reading: Freshness, since: number, deferral?: Deferral): string {
  return `<!-- trace-freshness: stale since ${new Date(since).toISOString()} -->\n`
    + `**The trace store is stale** (class \`${INCIDENT_CLASS}\`, ${homeProjectDeclaration().tracker[0].repo}#4437). ${freshnessLine(reading)}.${deferralNote(deferral)}\n\n`
    + "Look at `systemctl --user status a11ign-trace-ingest.service` and `journalctl --user -u a11ign-trace-ingest.service -n 50`, and run `trace -- --freshness`. "
    + `The ingest runs every five minutes, so this is posted once for the episode and not again until the store has turned what it is owed, has been current since, and has gone stale again.`;
}

/**
 * The one line `trace -- --freshness` and the unit print.
 * @param reading the freshness of the store
 */
export function freshnessLine(reading: Freshness): string {
  const newest = reading.newestTurnAt === null || reading.ageMs === null ? "the store holds no turn event" : `newest turn ${new Date(reading.newestTurnAt).toISOString()} (${howLong(reading.ageMs)} ago)`;
  const span = `written in the last ${minutesOf(STALE_AFTER_MS)} minutes and past the ${minutesOf(QUIET_MS)}-minute hold-back`;
  const who = reading.working ? `a session is working (a message ${span})` : `no session is working (no message ${span})`;
  const oldest = reading.unmet.reduce((min, message) => Math.min(min, message.at), Infinity);
  const stale = reading.unmet.length === 0 ? "not stale" : `STALE (${reading.unmet.length} message${reading.unmet.length === 1 ? "" : "s"} owed a turn ${reading.unmet.length === 1 ? "has" : "have"} none; the oldest is from ${new Date(oldest).toISOString()})`;
  return `trace store: ${newest}; ${who}: ${stale}`;
}
