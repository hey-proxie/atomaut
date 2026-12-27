import type { GithubIncident, IncidentNaming, StatusComponent, StatusEnvelope, StatusIncident, StatusSummary } from "./github-status-reading.types.ts";

/**
 * The gate's call to GitHub's status page, made once a tick, and the reading of its answer: whether the three components the runner gate depends on are down, clear or unknown.
 */

/**
 * The bound on the status call, 3 s at most. It fails open: a late or failed read holds nothing.
 */
export const GITHUB_STATUS_TIMEOUT_MS = 3000;

/** The row's three: a job that cannot START (Actions), cannot be READ (API Requests) or cannot be PUSHED to (Git Operations). Copilot, Pages and the rest are not runner starts. */
const INCIDENT_COMPONENTS = Object.freeze(["Actions", "API Requests", "Git Operations"]);

/** Every status the page has reported for a component. One outside this set is a page the gate does not understand, which is UNKNOWN and never an incident. */
const COMPONENT_STATUSES = Object.freeze(["operational", "degraded_performance", "partial_outage", "major_outage", "under_maintenance"]);

/**
 * PURE. What the status page's answer says about the three components, as `incident`, `clear` or `unknown`. UNKNOWN IS NEVER A HOLD: a fetch that failed, a
 * non-200, a body that is not JSON, one that names none of the three components, or a component status the gate has not seen all leave the gate exactly as it
 * was. A KNOWN non-operational component outranks an unknown one beside it, because it is the one that says something.
 * @param envelope what the worker wrote
 */
export function githubIncidentOf(envelope: StatusEnvelope): GithubIncident {
  const wallMs = typeof envelope?.wallMs === "number" ? envelope.wallMs : undefined;
  if (!envelope || typeof envelope !== "object") return unknownReading("no answer", wallMs);
  if (envelope.error) return unknownReading(`the fetch failed (${envelope.error})`, wallMs);
  if (envelope.status !== 200) return unknownReading(`HTTP ${envelope.status}`, wallMs);
  const summary = summaryOfBody(envelope.body);
  if (summary === undefined) return unknownReading("the body was not JSON", wallMs);
  return readingOfComponents(summary, wallMs);
}

function summaryOfBody(body: string | undefined) {
  try {
    return JSON.parse(String(body));
  } catch {
    return undefined;
  }
}

function readingOfComponents(summary: StatusSummary | null, wallMs: number | undefined): GithubIncident {
  const components: StatusComponent[] = Array.isArray(summary?.components) ? summary?.components : [];
  const seen = INCIDENT_COMPONENTS.map((name) => components.find((c) => c?.name === name)).filter((c): c is StatusComponent => c !== undefined);
  if (seen.length === 0) return unknownReading("none of the three components was named", wallMs);
  const down = seen.filter((c) => COMPONENT_STATUSES.includes(c.status) && c.status !== "operational");
  if (down.length > 0) return { state: "incident", ...incidentNamed(summary, down), components: down.map((c) => ({ name: c.name, status: c.status })), wallMs };
  const unrecognised = seen.filter((c) => !COMPONENT_STATUSES.includes(c.status));
  return unrecognised.length > 0 ? unknownReading(`${unrecognised[0].name} reported "${unrecognised[0].status}", a status the gate does not know`, wallMs) : { state: "clear", wallMs };
}

function unknownReading(why: string, wallMs: number | undefined): GithubIncident {
  return { state: "unknown", why, wallMs };
}

/**
 * The incident to NAME: the unresolved one that touches one of the three components, else the first, else the component's own words. Its `id` keys the
 * signal, so the same incident on the next tick is the same order.
 *
 * @param summary the status page's answer
 * @param down the components that are not operational
 */
function incidentNamed(summary: StatusSummary | null, down: StatusComponent[]): IncidentNaming {
  const incidents: StatusIncident[] = Array.isArray(summary?.incidents) ? summary?.incidents : [];
  const touching = incidents.find((i) => (i?.components ?? []).some((c) => INCIDENT_COMPONENTS.includes(c?.name))) ?? incidents[0];
  return { name: String(touching?.name ?? `${down[0].name} is ${down[0].status}`), id: touching?.id ? String(touching.id) : null };
}
