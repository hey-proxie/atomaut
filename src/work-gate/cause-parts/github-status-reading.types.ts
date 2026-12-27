import type { spawn } from "node:child_process";

/** What GitHub's status page says about the runner gate: an incident, clear, or unknown (which never holds anything). */
export type GithubIncident = { state: "incident", name: string, id: string | null, components: { name: string, status: string }[], wallMs?: number } | { state: "clear", wallMs?: number } | { state: "unknown", why: string, wallMs?: number };

/** The means of collecting one started status call: `settle` returns its reading once the orders are decided. */
export type GithubStatusReading = { settle: () => GithubIncident; };

/** The options of `startGithubStatus`, by name; each is defaulted. */
export type StartGithubStatusOptions = { url?: string; timeoutMs?: number; file?: string; spawnWorker?: typeof spawn; nowMs?: () => number; };

/** What the status worker is started with. */
export type StatusWorkerStart = { url: string; timeoutMs: number; file: string; token: string; spawnWorker: typeof spawn };

/** A descriptor reading the answer of a worker that started, or why it did not start. */
export type StartedStatusWorker = { answer: number; failure?: undefined } | { answer?: undefined; failure: string };

/** The inputs of collecting the answer: the descriptor of the file the worker writes, this tick's token, the deadline and the clock. */
export type StatusCollectInput = { answer: number; token: string; deadline: number; nowMs: () => number; };

/** What the worker wrote: the HTTP status and body, or the error, and how long the call took. */
export type StatusEnvelope = { status?: number; body?: string; error?: string; wallMs?: number; };

/** One of the status page's components, with its status. */
export type StatusComponent = { name: string; status: string };

/** One of the status page's incidents, with its name, id and components. */
export type StatusIncident = { name?: string; id?: string; components?: { name: string }[] };

/** The status page's summary: its components and its incidents. */
export type StatusSummary = { components?: StatusComponent[]; incidents?: StatusIncident[] };

/** The incident to name, with the id that keys its signal (`null` when the page gives none). */
export type IncidentNaming = { name: string; id: string | null; };
