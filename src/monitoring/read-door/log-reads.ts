/** The door's two reads of the log store: the failures (`readErrors` itself) and log lines by named fields, never by raw LogsQL, so that no query can reshape a secret past the patterns. */
import { exactFilter, readErrors } from "../../ticket-mode/failure-alerts/errors.ts";
import type { StorePost } from "../../ticket-mode/failure-alerts/errors.types.ts";
import { literalPattern } from "../../ticket-mode/failure-alerts/journal.ts";
import { countOf, iso, namesOf, windowOf } from "./asked.ts";
import type { LinesAsk, ReadAnswer, ReadInput, Row, Window } from "./door.types.ts";
import { fitted } from "./fit.ts";
import { floorOf } from "./floor.ts";
import { holdsSecret, judged, shortenedCut } from "./hidden.ts";
import { DEFAULT_LINES, MAX_LINES } from "./limits.ts";
import { postedToStore } from "./store.ts";

const LEVELS: ReadonlySet<string> = new Set(["info", "warn", "error"]);

export const refusal = (status: number, error: string): ReadAnswer => ({ status, body: { error } });

/** The window of a log read, no earlier than the floor; or the answer when the request names none or the floor cannot be read. */
function flooredWindow({ params, now, directory }: ReadInput): { window: Window; cut: string[] } | ReadAnswer {
  const named = windowOf(params, now);
  if ("error" in named) return refusal(400, named.error);
  const floor = floorOf(directory);
  if (floor === null) return refusal(503, "the door does not know since when it may read the logs (read-door.since is missing or unreadable): run `atomaut update` on the store's host");
  if (named.window.sinceMs >= floor) return named;
  const cut = [...named.cut, `the window starts at ${iso(floor)}: log reads reach no further back than the door's first install`];
  return { window: { sinceMs: floor, untilMs: named.window.untilMs }, cut };
}

/** A post for the log store that keeps whole rows only of an answer the door stopped reading, and remembers that it did. */
function wholeRows({ limits }: ReadInput): { post: StorePost; cut: () => string[] } {
  let isStopped = false;
  const post: StorePost = async (url, body, signal) => {
    const answer = await postedToStore({ url, body, signal, limits });
    if (!answer.isStopped) return answer;
    isStopped = true;
    return { response: answer.response, text: answer.text.slice(0, answer.text.lastIndexOf("\n") + 1) };
  };
  return { post, cut: () => (isStopped ? [`the store's answer was over ${limits.storeBytes / (1024 * 1024)} MB: its first whole rows are kept`] : []) };
}

/** A store failure as the door says it. The store's words may quote the query, so they pass the secret check too. */
function storeFailure(error: unknown): ReadAnswer {
  const said = (error as Error).message;
  return refusal(502, `the log store could not be read${holdsSecret([said]) ? "" : `: ${said}`}`);
}

/** `GET /read/v1/errors`: the failed units and repeated errors of the window. */
export async function errorsRead(input: ReadInput): Promise<ReadAnswer> {
  const names = namesOf(input.params);
  if ("error" in names) return refusal(400, names.error);
  const floored = flooredWindow(input);
  if ("status" in floored) return floored;
  const { window } = floored;
  const store = wholeRows(input);
  try {
    const read = window.untilMs <= window.sinceMs ? { failedUnits: [], errors: [] } : await readErrors(input.stores.logs, { ...names, ...window }, input.limits.readMs, store.post);
    const failed = judged<Row>(read.failedUnits);
    const errors = judged<Row>(read.errors);
    const failedFit = fitted(failed.rows);
    const errorsFit = fitted([...failedFit.rows, ...errors.rows]);
    const kept = errorsFit.rows.slice(failedFit.rows.length);
    const hidden = failed.hidden + errors.hidden;
    const cut = [...floored.cut, ...store.cut(), ...shortenedCut(failed.shortened + errors.shortened), ...failedFit.cut, ...errorsFit.cut];
    return {
      status: 200,
      body: { since: window.sinceMs, until: window.untilMs, failedUnits: failedFit.rows, errors: kept, hidden, cut },
      log: { ...window, rows: failedFit.rows.length + kept.length, cut, hidden },
    };
  } catch (error) {
    return storeFailure(error);
  }
}

/** The lines `params` ask for, or why they are refused. */
function linesAsk(params: URLSearchParams): LinesAsk | { error: string } {
  const names = namesOf(params);
  if ("error" in names) return names;
  const level = params.get("level");
  if (level !== null && !LEVELS.has(level)) return { error: "level is info, warn or error" };
  const asked = countOf(params, "limit", DEFAULT_LINES);
  if (asked === null) return { error: "limit is a whole number of lines above 0" };
  const match = params.get("match");
  const filter = [exactFilter("host", names.host), exactFilter("unit", names.unit), exactFilter("level", level ?? undefined), match ? ` _msg:~${JSON.stringify(literalPattern(match))}` : ""].join("").trim();
  const cut = asked > MAX_LINES ? [`the limit ${asked} was lowered to ${MAX_LINES} lines`] : [];
  return { filter: filter || "*", limit: Math.min(asked, MAX_LINES), cut };
}

const lineOf = (row: Record<string, string>): Row => ({ time: row["_time"] ?? "", host: row["host"] ?? "", unit: row["unit"] ?? "", level: row["level"] ?? "", text: row["_msg"] ?? "" });

/** The newest rows of `ask` in `window`, one more than the limit, so that a cut is known. */
async function newestRows(input: ReadInput, ask: LinesAsk, { window, post }: { window: Window; post: StorePost }): Promise<Record<string, string>[]> {
  if (window.untilMs <= window.sinceMs) return [];
  const query = `${ask.filter} | sort by (_time desc) | limit ${ask.limit + 1} | fields _time, host, unit, level, _msg`;
  const body = new URLSearchParams({ query, start: iso(window.sinceMs), end: iso(window.untilMs) });
  const { response, text } = await post(`${input.stores.logs}/select/logsql/query`, body, AbortSignal.timeout(input.limits.readMs));
  if (!response.ok) throw new Error(`it answered ${response.status}`);
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Record<string, string>);
}

/** `GET /read/v1/lines`: the newest log lines of the window that the named fields hold, oldest first. */
export async function linesRead(input: ReadInput): Promise<ReadAnswer> {
  const ask = linesAsk(input.params);
  if ("error" in ask) return refusal(400, ask.error);
  const floored = flooredWindow(input);
  if ("status" in floored) return floored;
  const store = wholeRows(input);
  try {
    const found = await newestRows(input, ask, { window: floored.window, post: store.post });
    const clean = judged(found.slice(0, ask.limit).map(lineOf));
    const fit = fitted(clean.rows);
    const more = found.length > ask.limit ? [`more than ${ask.limit} lines matched: the newest ${ask.limit} are kept`] : [];
    const cut = [...floored.cut, ...ask.cut, ...more, ...store.cut(), ...shortenedCut(clean.shortened), ...fit.cut];
    return {
      status: 200,
      body: { since: floored.window.sinceMs, until: floored.window.untilMs, lines: fit.rows.toReversed(), hidden: clean.hidden, cut },
      log: { ...floored.window, rows: fit.rows.length, cut, hidden: clean.hidden },
    };
  } catch (error) {
    return storeFailure(error);
  }
}
