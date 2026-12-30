// @ts-check
/**
 * What the worker says of a run: its handed-back reason, the board's resume of it, and the login or the Claude allowance it waits for.
 */
import { workingNote } from "../pull-status-and-notes/run-notes.ts";
import { clockOf } from "../run-view/update-banner.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";

/**
 * The day of a reset that is not today, as the card names it, `15 Oct `, or nothing for one later today: the viewer's clock, as {@link clockOf} is. PURE.
 * @param ms the reset's time, in milliseconds
 * @param now the time the card is drawn at, in milliseconds
 */
export const dayOf = (ms: number, now: number): string =>
  (new Date(ms).toDateString() === new Date(now).toDateString() ? "" : `${new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} `);

/** What the card says when the pane had lost the run's environment: the board started the run again with it, or could not. */
const ENVIRONMENT_LINES = {
  restored: "its environment was restored",
  missing: "environment missing: the gh wrapper will refuse its pull request until it is restarted",
} as const;

/**
 * What the worker says of a run: its handed-back reason, the board's resume of it, the background work it is waiting on, the question it asked, why it stopped, or where its work belongs. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
export function askedReason(entry: ViewEntry, now?: number): string | null {
  const note = workingNote(entry, now);
  const resumed = resumeLine(entry);
  if (entry.handedBack) return entry.handedBack;
  const login = loginLine(entry);
  if (login !== null) return login;
  const allowance = allowanceLine(entry, now);
  if (allowance !== null) return allowance;
  if (note !== null && !note.stalled) return resumed === null ? note.text : `${resumed}; ${note.text}`;
  if (resumed !== null) return resumed;
  return outcomeAsked(entry.outcome);
}

function outcomeAsked(outcome: ViewEntry["outcome"]): string | null {
  if (outcome === undefined) return null;
  if (outcome.kind === "wrong-repo") return `Belongs in: ${outcome.where}`;
  if (outcome.kind === "no-outcome") return "Stopped without writing an outcome";
  return ["needs-human", "crashed", "checked", "done"].includes(outcome.kind) ? outcome.reason ?? null : null;
}

/**
 * What the card of the run `entry` says while its pane is at Claude Code's login screen, or null: `Waiting: Claude login`. The host's sentence, with the host and the command, is the banner's and the needs-you item's. PURE.
 * @param entry the run's card entry
 */
export const loginLine = (entry: ViewEntry): string | null => (entry.phase === "running" && entry.loginHeld !== undefined ? "Waiting: Claude login" : null);

/**
 * What a running run's card says while its worker is out of Claude allowance, or null: `Waiting: allowance until 14:00`, with the day when the reset is not today, and, once the reset has
 * passed (`now`), that the allowance was due back then. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
export function allowanceLine(entry: ViewEntry, now?: number): string | null {
  const held = entry.allowance;
  if (held === undefined || entry.phase !== "running") return null;
  const at = `${dayOf(held.until, now ?? held.since)}${clockOf(held.until)}`;
  return now !== undefined && now >= held.until ? `Waiting: allowance, due back at ${at}` : `Waiting: allowance until ${at}`;
}

/**
 * What a running run's card says of the board's resume prompt, or null when it sent none: "Resumed after a restart at 15:27", "Idle since 15:22, resumed at 15:32", or, when herdr would not take the prompt,
 * "could not be prompted: <herdr's reason>". The times are the viewer's clock, as the card's other times are. PURE.
 * @param entry the run's card entry
 */
export function resumeLine(entry: ViewEntry): string | null {
  const { resume } = entry;
  if (resume === undefined || entry.phase !== "running") return null;
  if (resume.refused !== undefined) return `could not be prompted: ${resume.refused}${resume.environment === "missing" ? `; ${ENVIRONMENT_LINES.missing}` : ""}`;
  const what = resume.after === "restart" ? `Resumed after a restart at ${clockOf(resume.at)}` : `Idle since ${clockOf(resume.idleSince ?? resume.at)}, resumed at ${clockOf(resume.at)}`;
  return resume.environment === undefined ? what : `${what}; ${ENVIRONMENT_LINES[resume.environment]}`;
}
