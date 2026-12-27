/** The figures of `/api/health` as an instance of any version serves them. PURE. */
import { withoutNulls } from "../../lib/received.ts";
import type { HealthFigures } from "./health-figures.types.ts";

/**
 * `figures` with each run time left out that has nothing to say: an instance from before this form writes null for it, where this one leaves it out.
 * @param figures the figures as they came
 */
export const receivedFigures = (figures: HealthFigures): HealthFigures => ({ ...figures, runs: withoutNulls(figures.runs, ["holdingForMs", "startableForMs", "idleHeldForMs"]) });
