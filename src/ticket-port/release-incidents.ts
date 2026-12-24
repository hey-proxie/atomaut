import { delegates } from "../plugins/rows.ts";
export type { ClosedIncidentRead } from "../plugins/contracts/code-host-rows.ts";

/**
 * The operations live in the GitHub plugin (`plugins/github/rows/reports/release-incidents.ts`) behind the code host's `rows`. This file is core's delegate, so a caller's import does not change (`src/plugins/rows.ts`).
 */
export const { jobLogOf, closedIncidentsOf, createIncident, closeIncident } = delegates("jobLogOf", "closedIncidentsOf", "createIncident", "closeIncident");
