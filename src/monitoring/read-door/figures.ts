/** The door's read of the figure store: a MetricsQL expression over a window, without the label functions, with limits on its series and points. */
import { countOf, windowOf } from "./asked.ts";
import type { FiguresAsk, ReadAnswer, ReadInput, Series, StoreAnswer, StoredSeries, Window } from "./door.types.ts";
import { isReadableExpression } from "./expression.ts";
import { fitted } from "./fit.ts";
import { holdsSecret } from "./hidden.ts";
import { MAX_EXPRESSION_CHARS, MAX_POINTS, MAX_SERIES } from "./limits.ts";
import { refusal } from "./log-reads.ts";
import { postedToStore } from "./store.ts";
import { wholeSeries } from "./whole-series.ts";

const DEFAULT_STEP_S = 60;
/** VictoriaMetrics rounds the ends of a long window out to whole steps, which can add points. */
const ALIGNMENT_POINTS = 3;

/** The figures `params` ask for over `window`, or why they are refused. */
function figuresAsk(params: URLSearchParams, { sinceMs, untilMs }: Window): FiguresAsk | { error: string } {
  const query = params.get("query") ?? "";
  if (query === "") return { error: "query must be a MetricsQL expression" };
  if (query.length > MAX_EXPRESSION_CHARS) return { error: `query holds at most ${MAX_EXPRESSION_CHARS} characters` };
  if (!isReadableExpression(query)) return { error: "query may use no label function and no backslash outside a quoted string" };
  const least = Math.ceil((untilMs - sinceMs) / 1000 / (MAX_POINTS - ALIGNMENT_POINTS));
  const asked = countOf(params, "step", Math.max(DEFAULT_STEP_S, least));
  if (asked === null) return { error: "step is a whole number of seconds above 0" };
  const cut = asked < least ? [`the step ${asked} s was raised to ${least} s: a series holds at most ${MAX_POINTS} points`] : [];
  return { query, step: Math.max(asked, least), cut };
}

/** Whether a label of `series` holds a secret, as its value or as `name=value`. */
const isSecretSeries = ({ metric }: StoredSeries): boolean => holdsSecret(Object.entries(metric).flatMap(([name, value]) => [value, `${name}=${value}`]));

/** The series of a store's answer, and what was cut of it on the way. */
function seriesOf({ text, isStopped }: StoreAnswer): { series: readonly StoredSeries[]; cut: string[] } {
  if (isStopped) return { series: wholeSeries(text), cut: ["the store's answer was too large: its first whole series are kept"] };
  return { series: (JSON.parse(text) as { data: { result: StoredSeries[] } }).data.result, cut: [] };
}

/** The series that are shown of `found`: none with a secret, at most the limit, each with its newest points. */
function shown(found: readonly StoredSeries[]): { series: Series[]; hidden: number; cut: string[] } {
  const clean = found.filter((series) => !isSecretSeries(series));
  const kept = clean.slice(0, MAX_SERIES);
  const long = kept.filter(({ values }) => values.length > MAX_POINTS).length;
  const fit = fitted(kept.map(({ metric, values }) => ({ labels: metric, points: values.slice(-MAX_POINTS) })));
  const cut = [
    ...(clean.length > MAX_SERIES ? [`${clean.length} series matched: the first ${MAX_SERIES} are kept`] : []),
    ...(long > 0 ? [`${long} series were cut to their newest ${MAX_POINTS} points`] : []),
    ...fit.cut,
  ];
  return { series: fit.rows, hidden: found.length - clean.length, cut };
}

/** The store's refusal of an expression or its failure, in its own words where they pass the secret check. */
function storeRefusal({ response, text }: StoreAnswer): ReadAnswer {
  const isTheQuerys = response.status === 400 || response.status === 422;
  const words = holdsSecret([text]) ? "" : `: ${text.slice(0, 500)}`;
  return refusal(isTheQuerys ? 400 : 502, `the figure store ${isTheQuerys ? "refused the query" : "could not be read"} (${response.status})${words}`);
}

/** `GET /read/v1/figures`: the series of an expression over the window. */
export async function figuresRead({ params, now, stores, limits }: ReadInput): Promise<ReadAnswer> {
  const named = windowOf(params, now);
  if ("error" in named) return refusal(400, named.error);
  const { window } = named;
  const ask = figuresAsk(params, window);
  if ("error" in ask) return refusal(400, ask.error);
  const body = new URLSearchParams({ query: ask.query, start: String(window.sinceMs / 1000), end: String(window.untilMs / 1000), step: `${ask.step}s` });
  try {
    const answer = await postedToStore({ url: `${stores.metrics}/api/v1/query_range`, body, signal: AbortSignal.timeout(limits.readMs), limits });
    if (!answer.response.ok) return storeRefusal(answer);
    const found = seriesOf(answer);
    const { series, hidden, cut: left } = shown(found.series);
    const cut = [...named.cut, ...ask.cut, ...found.cut, ...left];
    return { status: 200, body: { since: window.sinceMs, until: window.untilMs, step: ask.step, series, hidden, cut }, log: { ...window, rows: series.length, cut, hidden } };
  } catch {
    return refusal(502, "the figure store could not be read: it did not answer in time");
  }
}
