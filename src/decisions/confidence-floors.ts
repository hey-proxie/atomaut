/**
 * Nothing here reads a file, a switch or the provider: the log lines come in as parsed JSON, and a caller writes the result where the floor code reads it.
 */

import { ESCALATE_TURNS } from "../routes/engineer-escalation.ts";
import { WINDOW_TOO_SMALL_COMPACTIONS } from "../routes/engineer-route.ts";

/** The flat floor every question has now: the routing's own floor (`engineer-route.ts`). The host's `triage.minConfidence` defaults to 0.9, which is a separate floor. */
export const FLAT_FLOOR = 0.7;
/** The share of answers at or above a floor that must be right for the floor to be set there. */
export const RIGHT_RATE = 0.8;
/** The fewest judged answers a reading may rest on, counted above the floor it sets; under it the flat floor stands. */
export const MIN_SAMPLE = 30;
/** The candidate floors, lowest first: 0.50 to 0.95 in steps of 0.05. Integer steps, so 0.7 is exactly 70 / 100 and the comparison is exact. */
export const FLOOR_GRID: readonly number[] = Object.freeze(Array.from({ length: 10 }, (_, i) => (50 + i * 5) / 100));

/** The outcome label a first pass that merged writes (`recordRouteOutcome`'s). The one verdict that is right. */
export const FIRST_PASS_MERGED = "merged-first-pass";
const WRONG_OUTCOMES: ReadonlySet<string> = new Set(["not-first-pass", "escalated"]);
/** The most compactions one session may take and still have had a window big enough: the cap past which engineer-route.ts writes `window too small`. */
export const COMPACTIONS_TOO_MANY = WINDOW_TOO_SMALL_COMPACTIONS;
/** The most turns one session may take and still be a first pass: the cap a session escalates at (engineer-escalation.ts). */
export const TURNS_TOO_MANY = ESCALATE_TURNS;

/** A routing: one request line, with the outcome labels written for it after, in file order. `at` names the request when it has no `id`. */
type Routing = { id?: string; at: number; answers: Record<string, unknown>; outcomes: string[] };
/** A routing that carries a confidence and could not be judged: the name is its `id`, or the request's time when it has none. */
export type Unjoined = { name: string; reason: string };
/** One question's reading: the floor to set, whether it was measured (`calibrated`), why, and what it rests on. */
export type FloorReading = { floor: number; calibrated: boolean; reason: string; sample: number; rightRate?: number };
export type Calibration = { judged: number; floors: Record<string, FloorReading>; unjoined: Unjoined[] };
type Sample = { confidence: number; right: boolean };
type Judged = { routing: Routing; right: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What the trace store measured of a routing's session: its compactions and its turns. A figure that could not be read is absent, and absence is not a reading. */
export type Measured = { compactions?: number; turns?: number };

/**
 * THE FLOOR OF EACH QUESTION OF `options.use`, read from the decision log's parsed lines. Every routing is either judged (its outcome gives a verdict, applied to each of its
 * answers) or unjoined (it carries a confidence and no verdict, so it is named and counted). A question with no judged answers gets the flat floor with a reason, never a guess.
 * The routing's outcome is the only evidence of whether its confidence was right. A first-pass merge over either cap is wrong, since its window or its escalation cap was too small for it.
 * The trace store measures those figures and this module does not read it, so the caller passes them in by routing id; a figure only ever turns a right verdict wrong.
 * @param lines the decision log's lines, parsed
 * @param options the routing kind and the floors to read
 * @param options.use the routing kind (`use`) whose floors are read
 * @param options.flatFloor the floor that stands when no reading can be made, `FLAT_FLOOR` by default
 * @param options.measured what the trace store measured of each routing, by its id
 */
export function calibrateFloors(lines: readonly unknown[], options: { use: string; flatFloor?: number; measured?: ReadonlyMap<string, Measured> }): Calibration {
  const flat = options.flatFloor ?? FLAT_FLOOR;
  const routings = routingsIn(lines, options.use);
  const questions = [...new Set(routings.flatMap((routing) => Object.keys(routing.answers)))];
  const { judged, unjoined } = judgeRoutings({ routings, questions, measured: options.measured });
  const floors = Object.fromEntries(questions.map((question) => [question, readingFor(samplesOf(judged, question), flat)]));
  return { judged: judged.length, floors, unjoined };
}

function judgeRoutings({ routings, questions, measured }: { routings: Routing[]; questions: string[]; measured: ReadonlyMap<string, Measured> | undefined }): { judged: Judged[]; unjoined: Unjoined[] } {
  const unjoined: Unjoined[] = [];
  const judged: Judged[] = [];
  for (const routing of routings) {
    const right = verdictWithFigures(routing, measured);
    if (right !== undefined) judged.push({ routing, right });
    else if (questions.some((question) => confidenceOf(routing, question) !== undefined)) unjoined.push(unjoinedOf(routing));
  }
  return { judged, unjoined };
}

function verdictWithFigures(routing: Routing, measured: ReadonlyMap<string, Measured> | undefined): boolean | undefined {
  const outcomeVerdict = verdictOfRouting(routing.outcomes);
  const figures = routing.id === undefined ? undefined : measured?.get(routing.id);
  const overCapped = figures !== undefined && ((figures.compactions ?? 0) > COMPACTIONS_TOO_MANY || (figures.turns ?? 0) > TURNS_TOO_MANY);
  return outcomeVerdict === true && overCapped ? false : outcomeVerdict;
}

function unjoinedOf(routing: Routing): Unjoined {
  const last = routing.outcomes.at(-1);
  return { name: routing.id ?? `the request at ${routing.at}`, reason: last === undefined ? "no outcome has been recorded" : `no outcome that judges it (last: ${last})` };
}

function samplesOf(judged: readonly Judged[], question: string): Sample[] {
  return judged.flatMap(({ routing, right }): Sample[] => {
    const confidence = confidenceOf(routing, question);
    return confidence === undefined ? [] : [{ confidence, right }];
  });
}

/**
 * The one reading for a question's judged answers: the lowest floor on the grid that keeps at least {@link MIN_SAMPLE} answers, right at {@link RIGHT_RATE}.
 * The flat floor stands when the sample is too small or no floor reaches the rate, so a floor is never invented. Higher floors keep fewer answers, so once one is short every higher one is too.
 * @param samples the judged answers of one question
 * @param flat the floor that stands when no reading is made
 */
function readingFor(samples: readonly Sample[], flat: number): FloorReading {
  if (samples.length < MIN_SAMPLE) {
    return { floor: flat, calibrated: false, reason: `${samples.length} judged answers, under the minimum of ${MIN_SAMPLE}: the flat ${flat} stands`, sample: samples.length };
  }
  for (const floor of FLOOR_GRID) {
    const reading = readingAtFloor(samples, floor);
    if (reading !== undefined) return reading;
  }
  return { floor: flat, calibrated: false, reason: `no floor keeps ${RIGHT_RATE} right over ${MIN_SAMPLE} answers: the flat ${flat} stands`, sample: samples.length };
}

function readingAtFloor(samples: readonly Sample[], floor: number): FloorReading | undefined {
  const above = samples.filter((s) => s.confidence >= floor);
  if (above.length < MIN_SAMPLE) return undefined;
  const rightRate = above.filter((s) => s.right).length / above.length;
  if (rightRate < RIGHT_RATE) return undefined;
  return { floor, calibrated: true, reason: `the lowest floor at which the answers at or above it are right at ${RIGHT_RATE} or more`, sample: above.length, rightRate };
}

function confidenceOf(routing: Routing, question: string): number | undefined {
  const answer = routing.answers[question];
  return isRecord(answer) && typeof answer.confidence === "number" ? answer.confidence : undefined;
}

/**
 * The last verdict the routing's outcomes give: a later judged outcome is what it led to, and a reuse written after it is not.
 * @param outcomes the routing's outcome labels, in file order
 */
function verdictOfRouting(outcomes: readonly string[]): boolean | undefined {
  for (const outcome of [...outcomes].reverse()) {
    const verdict = verdictOf(outcome);
    if (verdict !== undefined) return verdict;
  }
  return undefined;
}

/**
 * Right (`true`), wrong (`false`), or no verdict (`undefined`) for one outcome label. Only a first-pass merge is right: a reused route, a refusal, an override, or a route
 * closed without a merge says nothing about the route.
 * @param outcome the outcome label a routing was closed with
 */
export function verdictOf(outcome: string): boolean | undefined {
  if (outcome === FIRST_PASS_MERGED) return true;
  return WRONG_OUTCOMES.has(outcome) ? false : undefined;
}

/**
 * The routings of `use` in file order. A request opens one; an outcome line closes nothing, it is added to the routing its `id` last opened.
 * @param lines the decision log's lines, parsed
 * @param use the routing kind to read
 */
function routingsIn(lines: readonly unknown[], use: string): Routing[] {
  const routings: Routing[] = [];
  const open = new Map<string, Routing>();
  for (const line of lines) noteRoutingLine({ line, use, routings, open });
  return routings;
}

function noteRoutingLine({ line, use, routings, open }: { line: unknown; use: string; routings: Routing[]; open: Map<string, Routing> }): void {
  if (!isRecord(line) || line.use !== use) return;
  const id = typeof line.id === "string" ? line.id : undefined;
  if (isRecord(line.answers)) openRouting({ routing: requestRouting(line, id, line.answers), routings, open });
  else if (typeof line.outcome === "string" && id !== undefined) open.get(id)?.outcomes.push(line.outcome);
}

function requestRouting(line: Record<string, unknown>, id: string | undefined, answers: Record<string, unknown>): Routing {
  return { ...(id === undefined ? {} : { id }), at: typeof line.at === "number" ? line.at : 0, answers, outcomes: [] };
}

function openRouting({ routing, routings, open }: { routing: Routing; routings: Routing[]; open: Map<string, Routing> }): void {
  routings.push(routing);
  if (routing.id !== undefined) open.set(routing.id, routing);
}
