/**
 * module: what the Run detail page says of one run -- which board it is, the callout, the steps, the pull requests, the properties and the header buttons -- as pure functions of the queue the shell reads.
 *
 * EVERY WORD ABOUT A RUN IS board-view's. The status, the verbs, the reason, the prompt, the wait, the working note and the completed line come from `src/ticket-mode/board-view/*.ts`, as `ui.html` and the Runs page use them; the
 * page's models only arrange what they return. The twelve boards are one template switched by `state`, so `boardOf` picks the state a run is drawn as, and the sections read the run.
 *
 * This file holds the header: its timing, status word and buttons. Each other section is a module of `run-detail-model/`.
 */
import { shownStatus } from "../../../src/ticket-mode/board-view/pull-status-and-notes/shown-status.ts";
import { terminalLink } from "../../../src/ticket-mode/board-view/pull-status-and-notes/terminal-links.ts";
import { safeHref, terminalOpenHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { QueueView, RunAction } from "../api/types.ts";
import { actionsOf } from "../runs/actions/run-actions.ts";
import type { RowAction } from "../runs/actions/run-actions.types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import { labelOf, since, timingOf } from "../runs/runs-model.ts";
import type { ButtonTone, HeaderAction, RunBoard, RunTimes, TerminalTarget } from "./run-detail-model.types.ts";

/**
 * The two timing words after the status: "Running 52m" and "Started 52 min ago", or "Not started" and "Queued 2 min ago" for a run still on the queue. PURE.
 * @param entry the run whose timing is drawn
 * @param now the time the words are worked out at, in milliseconds
 */
export function timesOf(entry: RunEntry, now: number): RunTimes {
  if (entry.phase === "queued" || entry.startedAt === undefined) return { timing: "Not started", started: `Queued ${since(entry.queuedAt ?? now, now)} ago` };
  const { timing, started = "" } = timingOf(entry, now);
  return { timing, started };
}

/** The colour class of the status word in the header: the boards'. Ready to merge and Completed take the lighter green their callout titles do. */
export const STATUS_WORD_TONE: Readonly<Record<RunBoard, string>> = {
  running: "tone-warn", needs: "tone-warn", handback: "tone-warn", ready: "tone-done", publishing: "tone-warn", published: "tone-published", done: "tone-done", failed: "tone-danger", cancelled: "tone-muted", queued: "tone-quiet", blocked: "tone-quiet", awaiting: "tone-planning",
};

/**
 * The status word of the header: the words of the run's shown status.
 * @param entry the run whose status word is drawn
 * @param queue the queue the shell read, for its publish run and its entries
 */
export const statusWordOf = (entry: RunEntry, queue: Pick<QueueView, "publish" | "entries">): string => labelOf(shownStatus(entry, queue.publish, queue.entries));

/** The words of each verb on a header button: `ui.html`'s, which are the Runs page's names but for Stop and Dismiss, which the Runs board names for its icons. */
const LABEL_OF: Readonly<Partial<Record<RunAction, string>>> = { stop: "Stop", dismiss: "Dismiss" };

const TONE_OF: Readonly<Partial<Record<RunAction, ButtonTone>>> = { stop: "danger", dismiss: "muted" };

/**
 * The header's buttons: exactly the verbs `runActions` returns for the run, in its order, with the board's words and colours and the backend's tooltips. PURE.
 * @param entry the run whose buttons are drawn
 * @param queue the queue the shell read
 */
export const headerActionsOf = (entry: RunEntry, queue: QueueView): HeaderAction[] =>
  actionsOf(entry, queue).map(({ verb, name, title }: RowAction) => ({ verb, label: LABEL_OF[verb] ?? name, title, tone: TONE_OF[verb] ?? "default" }));

/** What the board says when the terminal button is the run's one Talk to it. */
export const TERMINAL_TITLE = "Opens this run's session in herdr";

/**
 * Where the run's terminal button goes, or null when it has none: the page's own link to the run's session in herdr, for a run whose actions offer no `talk` verb (a running one), while the machine names a terminal and
 * the run holds a pane. There is one Talk to it per run, so a run that offers the verb has no terminal button. PURE.
 * @param entry the run whose terminal button is drawn
 * @param actions the header's buttons of the run
 * @param opened what the link opens
 * @param opened.terminal the terminal the machine names
 * @param opened.connection the instance the link opens on
 */
export function terminalHrefOf(entry: RunEntry, actions: readonly HeaderAction[], { terminal, connection }: TerminalTarget): string | null {
  if (connection === null || actions.some(({ verb }) => verb === "talk")) return null;
  const link = terminalLink(terminal, entry);
  return link === null || safeHref(link) === "" ? null : terminalOpenHref(connection, link);
}
