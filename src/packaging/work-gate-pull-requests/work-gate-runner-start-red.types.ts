import type { githubIncidentOf } from "../../work-gate/causes/org-health-github-incident.ts";

/** The GitHub incident a test puts in the status feed. */
export type Incident = ReturnType<typeof githubIncidentOf>;
/** An order the gate decides, as the red-pull-request tests read it. */
export type Order = { session: string, cause: string, subject: string, causeKey: string };
