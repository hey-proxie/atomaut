import type { RouteRow } from "../routes/engineer-route-program.ts";
import type { rig } from "./engineer-route-fixture.ts";

/** A decision-log line as the route tests read it: the row's id, and its outcome text. */
export type OutcomeLine = { id?: string; outcome?: string };

/** A decision-log line as the route tests read its reason: the outcome text, and the reason given for the route. */
export type ReasonLine = { outcome?: string; reason?: string };

/** The action run while stderr is captured. */
export type StderrAction = () => void;

/** One case where the provider does not decide a route: its label, the rig that gives it, the row routed, and the reason the fallback gives. */
export type FallsBackCase = { label: string; rigged: ReturnType<typeof rig>; row: RouteRow; reason: string };
