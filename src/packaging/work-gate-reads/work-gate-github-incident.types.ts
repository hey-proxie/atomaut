import type { githubIncidentOf } from "../../work-gate/causes/org-health-github-incident.ts";

/** What the status page reading says about the runner outage: an incident, clear, or unknown. */
export type Incident = ReturnType<typeof githubIncidentOf>;

/** An order the gate makes, as these tests read it. */
export type GateOrder = { session: string, cause: string, subject: string, discriminator: string, causeKey: string, prompt: string };

/** The options of the status summary: the Actions component's status, and fields spread over the summary last. */
export type SummaryOptions = { actions?: string; extra?: Record<string, unknown> };

/** The options of `hold`: the orders to hold, the incident, the GitHub answers, and the extra inputs of the hold. */
export type HoldOptions = { orders: GateOrder[]; incident: Incident; answers: Record<string, unknown>; extra?: Record<string, unknown>; asked?: string[] };

/** What holding the orders gives back: the orders that go out and the ones held. */
export type HoldResult = { orders: GateOrder[], held: { subject: string, session: string, why: string }[] };

/** The kind of a GitHub reply path, with the id the path carries. */
export type ReplyKind = { kind: "job" | "runJobs" | "runs" | "other"; id: string };

/** A status reading: its state and, when there is one, the incident's name and the wall time of the call. */
export type StatusReading = { state: string, name?: string, wallMs?: number };

/** A status page a child process serves: its address, and how to stop it. */
export type ServedPage = { url: string, stop: () => void };

/** A status-page case: the page's address, and the directory its file is kept in. */
export type StatusPageCase = { url: string; directory: string };

/** A stale-reading case: the page's address, how to stop it, and the file its earlier reading was kept in. */
export type StaleStatusCase = { url: string; stop: () => void; file: string };

/** The pull requests the last orders were made from, as the hold is handed them. */
export type SeenPulls = { prs: object[] };
