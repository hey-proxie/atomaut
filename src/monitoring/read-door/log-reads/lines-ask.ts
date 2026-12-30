/** The lines a request asks for, by named fields and never by raw LogsQL, so that no query can reshape a secret past the patterns. PURE. */
import { exactFilter } from "../../../ticket-mode/failure-alerts/errors.ts";
import { literalPattern } from "../../../ticket-mode/failure-alerts/journal.ts";
import { countOf, namesOf } from "../asked.ts";
import type { LineFields, LinesAsk, Refused } from "../door.types.ts";
import { DEFAULT_LINES, MAX_LINES } from "../limits.ts";

const LEVELS: ReadonlySet<string> = new Set(["info", "warn", "error"]);

/** The lines `parameters` ask for, or why they are refused. */
export function linesAsk(parameters: URLSearchParams): LinesAsk | Refused {
  const names = namesOf(parameters);
  if ("error" in names) return names;
  const level = parameters.get("level");
  if (level !== null && !LEVELS.has(level)) return { error: "level is info, warn or error" };
  const limit = countOf(parameters, "limit", DEFAULT_LINES);
  if (limit === null) return { error: "limit is a whole number of lines above 0" };
  return askOf({ ...names, level, match: parameters.get("match") }, limit);
}

/** The ask of the lines that hold `host`, `unit`, `level` and the literal `match`, the newest `limit` of them. */
function askOf({ host, unit, level, match }: LineFields, limit: number): LinesAsk {
  const text = match ? ` _msg:~${JSON.stringify(literalPattern(match))}` : "";
  const filter = `${exactFilter("host", host)}${exactFilter("unit", unit)}${exactFilter("level", level ?? undefined)}${text}`.trim();
  const cut = limit > MAX_LINES ? [`the limit ${limit} was lowered to ${MAX_LINES} lines`] : [];
  return { filter: filter || "*", isSearch: Boolean(match), limit: Math.min(limit, MAX_LINES), cut };
}
