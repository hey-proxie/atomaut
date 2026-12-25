import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Answer, Decision } from "../decisions/decision-provider.types.ts";
import { recordOutcome } from "../decisions/decision-provider.ts";
import type { RoutingDeclaration } from "../project/project-config.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, clampWindow } from "../worker-profile.ts";
import { QUESTIONS } from "../engineer-route/route-criteria.ts";
import { fallbackRoute, isTestsFirst, regionFileCount, SMALL_ROW_FILES } from "../engineer-route/route-row-reading.ts";
import { profileAt, sizeOf, windowAnswers, windowLabel, windowOf } from "../engineer-route/route-window-sizing.ts";
import { acceptPick, isHaikuDefaultOn, haikuDefaultVerdict, pickedText, routeQuestion, routingOf } from "../engineer-route/route-pick.ts";
import { atLeast, guardRouteCost } from "../engineer-route/route-costs.ts";
import { labelledRoute, whyHeld } from "../engineer-route/route-labels.ts";
import { haikuProfileOf, SONNET_MEDIUM, withPicked, withReason } from "../engineer-route/route-profiles.ts";
import { decideOnce, REUSED_LINE } from "../engineer-route/route-memory.ts";
import { readingsOf, scoreAtMost, showProbability, whyUnread } from "../engineer-route/route-probabilities.ts";
import { windowReportMain } from "../engineer-route/route-window-report.ts";
import { idOf } from "../engineer-route/route-shapes.ts";
import type { Chosen, Readings, Route, RouteDependencies, RouteRow, Routed, Via } from "../engineer-route/route-shapes.types.ts";
import type { ChoiceTaking, LabelledRouteInput, ProfiledInput, RegionSize, UnansweredChoiceInput, VerdictTaking, WindowInput } from "./engineer-route.types.ts";

export type { Answers, Readings, Route, RouteRow, Routed } from "../engineer-route/route-shapes.types.ts";
export { DEBUGGING_DATA, MECHANICAL_DATA, QUESTIONS, ROUTE_DATA, SCORE_LEVEL_DATA, SUBSYSTEMS_DATA } from "../engineer-route/route-criteria.ts";
export { doneWhenItems, fallbackRoute, isTestsFirst, regionEntries, regionSize, routeState, SMALL_ROW_FILES } from "../engineer-route/route-row-reading.ts";
export { fallbackWindow, LARGE_ROW_FILES, LARGEST_ROW_FILES, windowOf } from "../engineer-route/route-window-sizing.ts";
export { scoreAtMost } from "../engineer-route/route-probabilities.ts";
export { GUARD_DECISIONS, ROUTE_COSTLIER_THAN_FALLBACK, routeCostEvents, routeCostReading } from "../engineer-route/route-costs.ts";
export { acceptPick, HAIKU_DEFAULT_CI_FAILURES, isHaikuDefaultOn, pickedOf, routeQuestion } from "../engineer-route/route-pick.ts";
export { isWindowTooSmall, recordRouteOutcome, recordWindowTooSmall, WINDOW_TOO_SMALL_COMPACTIONS, windowReadings, windowReportLines } from "../engineer-route/route-window-report.ts";

/** The complexity `score` a Haiku row may be at most (3 since a11ign#4877, the chairman's direction on the trial report, a11ign#4627), and the one a Sonnet/medium row is. */
const HAIKU_MAX_SCORE = 3;
/** The score a row is at most when it is Haiku's on size alone (#4902). */
const HAIKU_SMALL_SCORE = 2;
const MEDIUM_SCORE = 3;
/** The scores whose probability the reading shows, each once when two are equal. */
const SHOWN_SCORES: readonly number[] = [HAIKU_MAX_SCORE, MEDIUM_SCORE];
/** Haiku/high on SIZE: P(score <= {@link HAIKU_SMALL_SCORE}) of at least this (#4902). */
export const HAIKU_MIN_P_SMALL = 0.6;
/** Haiku/high on CONTAINMENT: P(score <= {@link HAIKU_MAX_SCORE}) of at least this... */
export const HAIKU_MIN_P_SCORE = 0.9;
/** ...AND P(subsystems = yes) at most this... */
export const HAIKU_MAX_P_SUBSYSTEMS = 0.1;
/** ...AND P(debugging = yes) at most this. */
export const HAIKU_MAX_P_DEBUGGING = 0.25;
/** With no score given, a row the provider reads as mechanical at least this strongly may still go to Haiku from a small Region. The only place `mechanical` is a gate left. */
export const HAIKU_MIN_P_MECHANICAL = 0.65;
/** Sonnet/medium needs P(score <= {@link MEDIUM_SCORE}) of at least this... */
export const MEDIUM_MIN_P_SCORE = 0.6;
/** ...AND P(subsystems = yes) BELOW this. */
export const MEDIUM_MAX_P_SUBSYSTEMS = 0.5;
/** A row is held at Sonnet/high, whatever else is said, when P(debugging = yes) reaches this: the cause is not in the row, and a cheap tier is where that is expensive. */
const HOLD_AT_P_DEBUGGING = 0.5;

/** `regionFiles` is {@link regionFileCount}: 0 is a Region that names nothing, which is never "small". */
const isSmallRegion = (regionFiles: number): boolean => regionFiles > 0 && regionFiles <= SMALL_ROW_FILES;

const decided = ({ route, via, why, profile }: Pick<Routed, "route" | "via" | "why" | "profile">): Routed => ({ route, via, why, profile });
const ordinary = (via: Via, why: string): Routed => decided({ route: "sonnet/high", via, why, profile: null });
const alone = (routed: Routed): Chosen => ({ routed, provided: null });

/**
 * THE ROUTE OF ONE ROW. Overrides decide before the provider is asked: a `tier:haiku` label (the Haiku profile, or the ordinary one when the existing refusals say so) and a row nothing
 * may lower. Otherwise the four questions go through `decide`; any failure takes {@link fallbackRoute}. Every route is a decision-log line, and a provider route's line carries the
 * route the fallback would have taken (`[fallback would be X]`), which the guard ({@link routeCostReading}) compares. A start that reuses a remembered answer spends nothing, so it
 * writes one short line that no guard reads.
 * @param row the row being routed
 * @param dependencies the decision, log and clock dependencies
 */
export async function routeEngineer(row: RouteRow, dependencies: RouteDependencies): Promise<Routed> {
  const { routed: chosen, provided, reused } = await routeOnly(row, dependencies);
  const routed = sizeWindow({ routed: chosen, row, provided, dependencies });
  if (reused === true) {
    recordOutcome("model-routing", idOf(row), { outcome: REUSED_LINE, deps: dependencies });
    return routed;
  }
  recordOutcome("model-routing", idOf(row), { outcome: routeOutcomeLine(row, routed), deps: dependencies, reason: routed.reason });
  if (routed.via === "jev") guardRouteCost(dependencies);
  return routed;
}

/**
 * The line a route writes to the decision log: its route, window, the way it was taken, the pick, and the route the fallback would have taken.
 * @param row the row being routed
 * @param routed the route taken, with its window
 */
function routeOutcomeLine(row: RouteRow, routed: Routed): string {
  const window = `${windowLabel(windowOf(routed))}${routed.windowWhy === undefined ? "" : ` (${routed.windowWhy})`}`;
  const wouldBe = routed.via === "jev" ? ` [fallback would be ${fallbackRoute(row)}]` : "";
  const picked = routed.picked === undefined ? "" : ` ${pickedText(routed.route, routed.picked)}`;
  return `route ${routed.route} window ${window} via ${routed.via} (${routed.why})${picked}${wouldBe}`;
}


/**
 * THE ROUTE WITH ITS WINDOW. {@link clampWindow} has the last word, so a Haiku route is at its ceiling whatever the Region size or the provider says.
 * @param input the route, the row, the provider's answers and the dependencies
 * @param input.routed the route, before its window is sized
 * @param input.row the row whose Region is read
 * @param input.provided the provider's answers, when it gave any
 * @param input.dependencies the dependencies the switch is read from
 */
function sizeWindow({ routed, row, provided, dependencies }: WindowInput): Routed {
  const sizing = sizeOf(row, provided, dependencies);
  const model = routed.profile?.model ?? "sonnet";
  const tokens = clampWindow(model, sizing.tokens);
  const isHeld = sizing.tokens > AUTOCOMPACT_WINDOW_TOKENS && tokens < sizing.tokens;
  const note = isHeld ? `${sizing.basis}; held to the ceiling of ${model}` : (sizing.provider || tokens !== windowOf(routed) ? sizing.basis : null);
  return { ...routed, profile: profileAt(routed, tokens), ...(note === null ? {} : { windowWhy: note }) };
}

async function routeOnly(row: RouteRow, dependencies: RouteDependencies): Promise<Chosen> {
  const routing = routingOf(dependencies);
  const chosen = await chooseRoute(row, routing, dependencies);
  return routing.question === "choice" ? withPicked(chosen) : chosen;
}

/**
 * A `tier:<route>` label beats the provider for any configured route, and a row nothing may lower is never lowered.
 * @param row the row being routed
 * @param routing the project's `routing` block
 * @param dependencies the decision, log and clock dependencies
 */
async function chooseRoute(row: RouteRow, routing: RoutingDeclaration, dependencies: RouteDependencies): Promise<Chosen> {
  const labelled = labelledRoute(row.labels, routing.routes);
  if (labelled !== null) return alone(overridden(row, labelled, dependencies));
  const held = whyHeld(row);
  if (held !== null) return alone({ ...ordinary("refused", held), reason: held });
  return routing.question === "choice" ? routeByChoice(row, routing, dependencies) : routeByTraits(row, routing, dependencies);
}

/**
 * A label decides before the provider is asked. Haiku goes through the code `tier:haiku` always used; a Sonnet route is refused for a row nothing may lower, as Haiku is.
 * @param row the row being routed
 * @param labelled the route a label names, with the label
 * @param labelled.route the route it names
 * @param labelled.label the label itself
 * @param dependencies the dependencies the Haiku switch is read from
 */
function overridden(row: RouteRow, { route, label }: LabelledRouteInput, dependencies: RouteDependencies): Routed {
  if (route === "haiku/high") return haikuOverride(row, label, dependencies);
  const held = whyHeld(row);
  if (held !== null) return { ...ordinary("override", `${label} was refused: ${held}`), reason: `${label} was refused: ${held}` };
  return route === "sonnet/medium" ? decided({ route, via: "override", why: label, profile: SONNET_MEDIUM }) : ordinary("override", label);
}

function haikuOverride(row: RouteRow, label: string, dependencies: RouteDependencies): Routed {
  const haiku = haikuProfileOf(row, dependencies.haikuSwitchPath);
  if ("profile" in haiku) return decided({ route: "haiku/high", via: "override", why: label, profile: haiku.profile });
  const refusal = `${label} was refused: ${haiku.refused}`;
  return { ...ordinary("override", refusal), reason: refusal };
}

/**
 * The `traits` composition, as it was before #4904 and byte for byte. The why line names the probabilities that composed the route, so "sonnet/high" is never just the ordinary
 * profile. A distribution not given is a null, not a zero, and `composeRoute` says what its absence means.
 * @param row the row being routed
 * @param routing the project's `routing` block
 * @param dependencies the decision, log and clock dependencies
 */
async function routeByTraits(row: RouteRow, routing: RoutingDeclaration, dependencies: RouteDependencies): Promise<Chosen> {
  const { decision, reused } = await decideOnce(row, QUESTIONS, dependencies);
  if (decision.via === "none") return fallbackByTraits(row, dependencies, decision.reason);
  const composed = atLeast(composeRoute(readingsOf(decision.answers), { regionFiles: regionFileCount(row.body) }), routing.routes);
  const routed = profiled({ route: composed, via: "jev", row, haikuSwitch: dependencies.haikuSwitchPath });
  const refusedHaiku = composed === "haiku/high" && routed.profile === null ? `; ${routed.why}` : "";
  const why = `the provider's probabilities: ${readingLines(decision.answers).join(", ")}${refusedHaiku}`;
  const reason = unreadReasonOf(decision.answers);
  return { routed: { ...routed, why, ...(reason === undefined ? {} : { reason }) }, provided: windowAnswers(decision.answers), reused };
}

/**
 * The routed choice of a row the provider gave no answer for: the fallback route, with the provider's reason or a stated default.
 * @param row the row being routed
 * @param dependencies the decision, log and clock dependencies
 * @param reason the reason the provider gave, when it gave one
 */
function fallbackByTraits(row: RouteRow, dependencies: RouteDependencies, reason = "the provider gave no answer and no reason"): Chosen {
  const fallbackRouted = profiled({ route: fallbackRoute(row), via: "fallback", row, haikuSwitch: dependencies.haikuSwitchPath });
  return alone(withReason(fallbackRouted, reason));
}

/**
 * The reason some of a provider's probabilities were not given, or nothing when every one was.
 * @param answers the provider's answers, by question
 */
function unreadReasonOf(answers: Decision["answers"]): string | undefined {
  const unread = Object.keys(QUESTIONS).filter((name) => answers[name].probabilities === undefined);
  return unread.length === 0 ? undefined : `probabilities not given (${unread.map((name) => `${name}: ${whyUnread(answers[name])}`).join("; ")})`;
}

/**
 * The route as one choice (#4904). The four questions still run and are logged for the window and the route-accuracy reading; they no longer decide the route.
 * @param row the row being routed
 * @param routing the project's `routing` block
 * @param dependencies the decision, log and clock dependencies
 */
async function routeByChoice(row: RouteRow, routing: RoutingDeclaration, dependencies: RouteDependencies): Promise<Chosen> {
  const fallback = fallbackRoute(row);
  const clock = dependencies.now ?? Date.now;
  const started = clock();
  const defaulting = isHaikuDefaultOn(dependencies) && isTestsFirst(row);
  const { decision, reused } = await decideOnce(row, { ...QUESTIONS, route: routeQuestion(routing, fallback) }, dependencies);
  const ms = Math.max(0, clock() - started);
  const answer = decision.via === "none" ? null : decision.answers.route;
  const defaulted = defaulting ? haikuDefaultVerdict(answer, routing) : null;
  if (defaulted === null && decision.via === "none") return unansweredChoice({ row, decision, fallback, dependencies, ms });
  return choiceTaken({ row, decision, answer, verdict: defaulted ?? acceptPick(answer as Answer, fallback, routing), fallback, dependencies, ms, reused });
}

function profiled({ route, via, row, haikuSwitch }: ProfiledInput): Routed {
  if (route === "sonnet/high") return ordinary(via, "the ordinary profile");
  if (route === "sonnet/medium") return decided({ route, via, why: "a small row", profile: SONNET_MEDIUM });
  const haiku = haikuProfileOf(row, haikuSwitch);
  return "profile" in haiku ? decided({ route, via, why: "a mechanical row with a command Acceptance", profile: haiku.profile }) : ordinary(via, `Haiku was composed but refused: ${haiku.refused}`);
}

/**
 * THE ROUTE A SET OF PROBABILITIES COMPOSES, PURE (#4875, on #4764's rungs). Probably debugging an unknown failure holds a row at Sonnet/high ({@link HOLD_AT_P_DEBUGGING}). Otherwise,
 * in order: Haiku/high ({@link canTakeHaiku}: size and containment), Sonnet/medium ({@link canTakeMedium}), and ANYTHING ELSE is Sonnet/high as before. A question whose distribution was not given never lowers
 * a row, except that an unscored mechanical row in a small Region may go to Haiku and a debugging question not given does not hold one.
 * It reads probabilities, not confidence, so an answer split across adjacent levels still counts. Each threshold is low on purpose: a row sent down a tier wrongly is caught by the escalation
 * (`engineer-escalation.ts`), so being wrong costs little.
 * @param readings the provider's probabilities
 * @param size the row's size
 * @param size.regionFiles the files its Region names
 */
export function composeRoute(readings: Readings, { regionFiles }: RegionSize): Route {
  if (readings.debugging !== null && readings.debugging >= HOLD_AT_P_DEBUGGING) return "sonnet/high";
  if (canTakeHaiku(readings, regionFiles)) return "haiku/high";
  return canTakeMedium(readings) ? "sonnet/medium" : "sonnet/high";
}

/**
 * HAIKU IS CHOSEN ON SIZE AND CONTAINMENT, NOT ON MECHANICALNESS (#4902): our rows describe changes rather than listing every edit, so P(mechanical) had a median of 0.10 and never
 * reached 0.65, and nothing went to Haiku. Either the row is probably tiny (P(score <= 2)), or it is probably small AND contained (P(score <= 3), no subsystems, not debugging). A
 * distribution not given never qualifies a row on the containment branch. `mechanical` is logged and only decides an UNSCORED row in a small Region, as before.
 * @param readings the provider's probabilities
 * @param readings.mechanical P(mechanical = yes)
 * @param readings.subsystems P(subsystems = yes)
 * @param readings.debugging P(debugging = yes)
 * @param readings.score P(score = each level)
 * @param regionFiles the files the Region names
 */
function canTakeHaiku({ mechanical, subsystems, debugging, score }: Readings, regionFiles: number): boolean {
  if (score === null) return mechanical !== null && mechanical >= HAIKU_MIN_P_MECHANICAL && isSmallRegion(regionFiles);
  if (scoreAtMost(score, HAIKU_SMALL_SCORE) >= HAIKU_MIN_P_SMALL) return true;
  const isContained = subsystems !== null && subsystems <= HAIKU_MAX_P_SUBSYSTEMS && debugging !== null && debugging <= HAIKU_MAX_P_DEBUGGING;
  return isContained && scoreAtMost(score, HAIKU_MAX_SCORE) >= HAIKU_MIN_P_SCORE;
}

/**
 * A score that is probably at most {@link MEDIUM_SCORE}, and subsystems not probably yes (not given passes: a row this small is not reasoned across modules by default).
 * @param readings the provider's probabilities
 * @param readings.subsystems P(subsystems = yes)
 * @param readings.score P(score = each level)
 */
function canTakeMedium({ subsystems, score }: Readings): boolean {
  if (score === null || scoreAtMost(score, MEDIUM_SCORE) < MEDIUM_MIN_P_SCORE) return false;
  return subsystems === null || subsystems < MEDIUM_MAX_P_SUBSYSTEMS;
}

function unansweredChoice({ row, decision, fallback, dependencies, ms }: UnansweredChoiceInput): Chosen {
  const routed = withReason(profiled({ route: fallback, via: "fallback", row, haikuSwitch: dependencies.haikuSwitchPath }), decision.reason ?? "the provider gave no answer and no reason");
  return alone({ ...routed, picked: { pick: null, because: "fallback", probabilities: null, ms } });
}

function choiceTaken({ row, decision, answer, verdict, fallback, dependencies, ms, reused }: ChoiceTaking): Chosen {
  const taken = takeVerdict({ verdict, fallback, row, dependencies });
  const pick = answer === null || verdict.because === "invalid-option" ? null : String(answer.value);
  const because = taken.route === verdict.route ? verdict.because : "fallback";
  const provided = decision.via === "none" ? null : windowAnswers(decision.answers);
  return { routed: { ...taken, picked: { pick, because, probabilities: answer?.probabilities ?? null, ms } }, provided, reused };
}

/**
 * The verdict as a start. A Haiku route its switch or its refusals hold is NOT sent to Sonnet/high: the row takes the fallback it would have had, which is never dearer than the rule this replaced.
 * @param input the verdict, the row's fallback, the row and the dependencies
 * @param input.verdict the verdict to take
 * @param input.fallback the row's fallback route
 * @param input.row the row being routed
 * @param input.dependencies the dependencies the Haiku switch is read from
 */
function takeVerdict({ verdict, fallback, row, dependencies }: VerdictTaking): Routed {
  const { route, via, why } = verdict;
  if (route === "haiku/high") return takeHaikuVerdict({ verdict, fallback, row, dependencies });
  const routed = route === "sonnet/medium" ? decided({ route, via, why, profile: SONNET_MEDIUM }) : ordinary(via, why);
  return via === "jev" ? routed : withReason(routed, why);
}

function takeHaikuVerdict({ verdict, fallback, row, dependencies }: VerdictTaking): Routed {
  const { route, via, why } = verdict;
  const haiku = haikuProfileOf(row, dependencies.haikuSwitchPath);
  if ("refused" in haiku) return takeVerdict({ verdict: { route: fallback, via: "fallback", because: "fallback", why: `${why}; Haiku was refused: ${haiku.refused}` }, fallback, row, dependencies });
  return decided({ route, via, why, profile: haiku.profile });
}

/**
 * One reading per rung the route turns on, as it is printed on the route's line.
 * @param answers the provider's answers, by question
 */
function readingLines(answers: Record<string, Answer>): string[] {
  const { mechanical, subsystems, debugging, score } = readingsOf(answers);
  const yes = (name: "mechanical" | "subsystems" | "debugging", p: number | null): string => `P(${name}=yes)=${p === null ? `not given (${whyUnread(answers[name])})` : showProbability(p)}`;
  const levels = (upTo: number): string => `P(score<=${upTo})=${score === null ? `not given (${whyUnread(answers.score)})` : showProbability(scoreAtMost(score, upTo))}`;
  return [yes("mechanical", mechanical), yes("subsystems", subsystems), yes("debugging", debugging), ...[...new Set(SHOWN_SCORES)].map(levels)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await windowReportMain(process.argv.slice(2));
