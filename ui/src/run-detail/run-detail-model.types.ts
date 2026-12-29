import type { RunAction, ViewConnection } from "../api/types.ts";

/** The twelve states of the boards that draw a run; loading and run gone are the page's own. */
export type RunBoard = "running" | "needs" | "handback" | "ready" | "publishing" | "published" | "done" | "failed" | "cancelled" | "queued" | "blocked" | "awaiting";

/** How a header button is coloured: Stop in the danger colours, Dismiss muted, every other verb the default ghost. */
export type ButtonTone = "danger" | "muted" | "default";

/** One button of the header. */
export type HeaderAction = Readonly<{ verb: RunAction; label: string; title: string; tone: ButtonTone }>;

/** When a run started and how long it has been going, as the header and the properties draw them. */
export type RunTimes = Readonly<{ timing: string; started: string }>;

/** The terminal a run's header link opens, and the instance connection the link is made on. */
export type TerminalTarget = Readonly<{ terminal: string | null; connection: ViewConnection | null }>;
