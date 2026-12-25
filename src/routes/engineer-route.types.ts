import type { Answer, Decision } from "../decisions/decision-provider.types.ts";
import type { Provided, Route, RouteDeps as RouteDependencies, RouteRow, Routed, Verdict, Via } from "../engineer-route/route-shapes.ts";

/** A route before its window is sized, with the row, the provider's answers and the dependencies the switch is read from. */
export type WindowInput = { routed: Routed; row: RouteRow; provided: Provided | null; dependencies: RouteDependencies };

/** A label that names a route, with the label itself. */
export type LabelledRouteInput = { route: Route; label: string };

/** A route taken by a provider, a label or a fallback, with the row it is for and the Haiku switch it is read from. */
export type ProfiledInput = { route: Route; via: Via; row: RouteRow; haikuSwitch: string | undefined };

/** The number of files a row's Region names. */
export type RegionSize = { regionFiles: number };

/** A row the provider gave no answer for, with the route it falls back to and the time it took. */
export type UnansweredChoiceInput = { row: RouteRow; decision: Decision; fallback: Route; dependencies: RouteDependencies; ms: number };

/** A provider's answer to the one-choice question, taken as a start of the row. */
export type ChoiceTaking = { row: RouteRow; decision: Decision; answer: Answer | null; verdict: Verdict; fallback: Route; dependencies: RouteDependencies; ms: number; reused: boolean };

/** A verdict taken as a start, with the row's fallback route. */
export type VerdictTaking = { verdict: Verdict; fallback: Route; row: RouteRow; dependencies: RouteDependencies };
