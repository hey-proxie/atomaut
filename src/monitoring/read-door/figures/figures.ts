/** The door's read of the figure store: a MetricsQL expression over a window, without the label functions, with limits on its series and points. */
import { answered, refusal, storeFailure } from "../answers.ts";
import { countOf, windowOf } from "../asked.ts";
import type { CutWindow, FiguresAsk, FoundSeries, MatrixAnswer, ReadAnswer, Refused, ShownSeries, StoreAnswer, StoredSeries, StoreInput, Window } from "../door.types.ts";
import { fitted } from "../fitted.ts";
import { hasSecretIn } from "../hidden.ts";
import { MAX_EXPRESSION_CHARS, MAX_POINTS, MAX_SERIES } from "../limits.ts";
import { postedToStore } from "../store.ts";
import { isReadableExpression } from "./expression.ts";
import { isSecretSeries, secretExclusion } from "./secret-series.ts";
import { wholeSeries } from "./whole-series.ts";

const DEFAULT_STEP_S = 60;
/** VictoriaMetrics rounds the ends of a long window out to whole steps, which can add points. */
const ALIGNMENT_POINTS = 3;

/** `GET /read/v1/figures`: the series of the expression that the parameters of `input` hold, over the window they name. */
export async function figuresRead(input: StoreInput): Promise<ReadAnswer> {
  const named = windowOf(input.parameters, input.now);
  if ("error" in named) return refusal(400, named.error);
  const ask = figuresAsk(input.parameters, named.window);
  if ("error" in ask) return refusal(400, ask.error);
  return storedFigures(input, named, ask);
}

/** The figures `parameters` ask for over the window from `sinceMs` to `untilMs`, or why they are refused. */
function figuresAsk(parameters: URLSearchParams, { sinceMs, untilMs }: Window): FiguresAsk | Refused {
  const query = parameters.get("query") ?? "";
  if (query === "") return { error: "query must be a MetricsQL expression" };
  if (query.length > MAX_EXPRESSION_CHARS) return { error: `query holds at most ${MAX_EXPRESSION_CHARS} characters` };
  if (!isReadableExpression(query)) return { error: "query may use no label function and no backslash outside a quoted string" };
  const least = Math.ceil((untilMs - sinceMs) / 1000 / (MAX_POINTS - ALIGNMENT_POINTS));
  const asked = countOf(parameters, "step", Math.max(DEFAULT_STEP_S, least));
  if (asked === null) return { error: "step is a whole number of seconds above 0" };
  const cut = asked < least ? [`the step ${asked} s was raised to ${least} s: a series holds at most ${MAX_POINTS} points`] : [];
  return { query, step: Math.max(asked, least), cut };
}

async function storedFigures(input: StoreInput, named: CutWindow, ask: FiguresAsk): Promise<ReadAnswer> {
  try {
    return await figuresAnswer(input, named, ask);
  } catch (error) {
    return storeFailure("figure", error);
  }
}

/** The answer of the figure store of `input`, within its limits, to `query` in steps of `step` over the `window`, saying what was `cut` of the window and `raised` of the step. */
async function figuresAnswer(input: StoreInput, { window, cut }: CutWindow, { query, step, cut: raised }: FiguresAsk): Promise<ReadAnswer> {
  const { stores, limits } = input;
  const signal = AbortSignal.timeout(limits.readMs);
  const body = new URLSearchParams({ query, start: String(window.sinceMs / 1000), end: String(window.untilMs / 1000), step: `${step}s` });
  const exclusion = await secretExclusion(input, signal);
  if (exclusion !== null) body.set("extra_filters[]", exclusion);
  const answer = await postedToStore({ url: `${stores.metrics}/api/v1/query_range`, body, signal, limits });
  if (!answer.response.ok) return storeRefusal(answer);
  const found = seriesOf(answer);
  const { series, cut: left } = shown(found.series);
  return answered({ step, series }, { ...window, rows: series.length, cut: [...cut, ...raised, ...found.cut, ...left] });
}

/** The store's refusal of an expression or its failure, in the words of `text` where they pass the secret check, by the status of `response`. */
function storeRefusal({ response, text }: StoreAnswer): ReadAnswer {
  const isQueryRefused = response.status === 400 || response.status === 422;
  const words = hasSecretIn([text]) ? "" : `: ${text.slice(0, 500)}`;
  return refusal(isQueryRefused ? 400 : 502, `the figure store ${isQueryRefused ? "refused the query" : "could not be read"} (${response.status})${words}`);
}

/** The series of the `text` of a store's answer, which is no longer JSON when the door `isStopped` reading it. */
function seriesOf({ text, isStopped }: StoreAnswer): FoundSeries {
  if (isStopped) return { series: wholeSeries(text), cut: ["the store's answer was too large: its first whole series are kept"] };
  return { series: (JSON.parse(text) as MatrixAnswer).data.result, cut: [] };
}

/** The series that are shown of `found`: none with a secret, and no count of those, at most the limit, each with its newest points. */
function shown(found: readonly StoredSeries[]): ShownSeries {
  const clean = found.filter((series) => !isSecretSeries(series));
  const kept = clean.slice(0, MAX_SERIES);
  const long = kept.filter(({ values }) => values.length > MAX_POINTS).length;
  const fit = fitted(kept.map(({ metric, values }) => ({ labels: metric, points: values.slice(-MAX_POINTS) })));
  const many = clean.length > MAX_SERIES ? [`${clean.length} series matched: the first ${MAX_SERIES} are kept`] : [];
  const points = long > 0 ? [`${long} series were cut to their newest ${MAX_POINTS} points`] : [];
  return { series: fit.rows, cut: [...many, ...points, ...fit.cut] };
}
