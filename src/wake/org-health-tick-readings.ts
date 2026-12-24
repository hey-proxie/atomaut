/**
 * The org-health readings the wake tick takes from herdr and from its own deferral record: the panes stopped at a prompt, and the orders that have waited too long on a busy session.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { defaultRun } from "./exit-and-limits.ts";
import { orgHealthOrders } from "../org-health/fleet-build-readings.ts";
import { SIGNALS } from "../org-health/thresholds.ts";
import { orderStallReading, panePromptReading } from "../org-health/overdue-readings.ts";
import { persistentRoles } from "../project/project-roles.ts";
import { handoffBacklog } from "./fyi-queue.ts";
import { readDeferralHistory, stalledOrdersOf } from "./merge-queue-wait.ts";

/**
 * THE SCREENS THAT STOP A PANE UNTIL A PERSON ANSWERS, each as the words that must ALL be on the visible screen at once. One phrase alone is
 * not enough -- `git status` prints "working directory clean" in a healthy pane -- so a prompt is its heading AND one of its choices. THESE ARE
 * CODEX'S AND CLAUDE'S WORDS AS THE ROW QUOTES THEM, NOT A CAPTURE: both panes were closed before anyone read them, and a picker cannot be raised on
 * demand here. A reword upstream would be a silent miss, so each prompt is one row here, and the miss is a one-line fix with its test beside it.
 */
export const PROMPT_SCREENS = Object.freeze([
  { name: "Codex's working-directory picker", all: [/working directory/i, /(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "a trust prompt", all: [/do you trust (?:the )?(?:files|contents)/i, /(?:yes,? (?:proceed|continue|trust))|(?:\b1\.\s*yes\b)/i] },
]);

/**
 * THE ONE `org-health` ORDER FOR A PANE STOPPED AT A PROMPT, or none. herdr stamps no time on a screen, so the FIRST tick that saw a prompt is kept in
 * `pane-prompts` beside the ledger, `{ "<session>/<pane>": firstSeenMs }`, and rewritten from what THIS tick saw: a pane that answered or closed drops out, and a
 * new prompt in the same pane starts its own clock. An unreadable file is no history (every prompt is first seen now), the safe side: it delays an order and never
 * raises one early. A refused read is a stated unknown and never a clear, as {@link orderStallOrdersNow}'s.
 * @param given the ledger path, the clock, the herdr runner and the log
 * @param given.ledgerPath the delivery ledger's path
 * @param given.now the instant the prompts are read at
 * @param given.run runs herdr with the given arguments and returns its output
 * @param given.log writes a line of the report
 */
export function panePromptOrdersNow({ ledgerPath, now = Date.now(), run = defaultRun, log = (line) => process.stderr.write(line) }: { ledgerPath: string; now?: number; run?: (args: string[]) => string; log?: (line: string) => void; }) {
  try {
    return promptOrdersOf({ ledgerPath, now, run, log });
  } catch (err) {
    log(`org-health: ${SIGNALS.PANE_AT_PROMPT} UNKNOWN -- ${String((err as any)?.message ?? err).split("\n")[0].slice(0, 160)}; it is not read as clear.\n`);
    return [];
  }
}

function promptOrdersOf({ ledgerPath, now, run, log }: { ledgerPath: string; now: number; run: (args: string[]) => string; log: (line: string) => void; }) {
  const found = readPromptPanes(run);
  const path = `${dirname(ledgerPath)}/pane-prompts`;
  const prior = readPriorPromptTimes(path);
  const panes = found === null ? null : found.map((f) => ({ ...f, since: prior[`${f.session}/${f.pane}`] ?? now }));
  if (panes !== null) writeFileSync(path, `${JSON.stringify(Object.fromEntries(panes.map((p) => [`${p.session}/${p.pane}`, p.since])))}\n`);
  const reading = panePromptReading({ now, panes });
  if (reading.status === "unknown") log(`org-health: ${SIGNALS.PANE_AT_PROMPT} UNKNOWN -- ${reading.detail}; it is not read as clear.\n`);
  return orgHealthOrders([reading]);
}

function readPriorPromptTimes(path: string): Record<string, number> {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/**
 * EVERY PANE THAT IS NOT WORKING AND SHOWS A PROMPT, read through herdr: `workspace list` for the labels, `pane list` for the panes, `pane read --source
 * visible` for the screen of each pane that is not `working` (a working pane is a session at its task, and the read is the expensive call). `null` when the
 * two listings could not be read -- never `[]`, which says "none stand at a prompt". A SCREEN THAT COULD NOT BE READ IS SKIPPED, not guessed: that pane is
 * unproven, and one flaky read must not blank the signal for the other panes.
 * @param run runs herdr with the given arguments and returns its output
 */
export function readPromptPanes(run: (args: string[]) => string): { session: string; pane: string; prompt: string; }[] | null {
  const listing = readPaneListing(run);
  if (listing === null) return null;
  const found: { session: string; pane: string; prompt: string; }[] = [];
  for (const pane of listing.panes) {
    if (pane.agent_status === "working" || !listing.labels.has(pane.workspace_id)) continue;
    noteRaisedPrompt({ run, labels: listing.labels, pane, found });
  }
  return found;
}

function readPaneListing(run: (args: string[]) => string) {
  try {
    return { labels: workspaceLabelsOf(run), panes: JSON.parse(run(["--session", "org", "pane", "list"])).result.panes };
  } catch {
    return null;
  }
}

function workspaceLabelsOf(run: (args: string[]) => string) {
  return new Map(JSON.parse(run(["--session", "org", "workspace", "list"])).result.workspaces.map((w: any) => [w.workspace_id, String(w.label ?? "")]));
}

function noteRaisedPrompt({ run, labels, pane, found }: { run: (args: string[]) => string; labels: Map<any, any>; pane: any; found: { session: string; pane: string; prompt: string; }[]; }): void {
  const raised = raisedPromptOf(run, labels, pane);
  if (raised !== null) found.push(raised);
}

function raisedPromptOf(run: (args: string[]) => string, labels: Map<any, any>, pane: any): { session: string; pane: string; prompt: string; } | null {
  try {
    const prompt = promptOnScreen(run(["--session", "org", "pane", "read", pane.pane_id, "--source", "visible"]));
    return prompt === null ? null : { session: String(labels.get(pane.workspace_id)), pane: pane.pane_id, prompt };
  } catch {
    return null;
  }
}

/**
 * The name of the prompt `screen` shows, or `null` for a screen that shows none (an idle pane with no prompt is not raised).
 * @param screen the pane's visible text
 */
export function promptOnScreen(screen: string): string | null {
  return PROMPT_SCREENS.find((p) => p.all.every((pattern) => pattern.test(screen)))?.name ?? null;
}

/**
 * #3448: THE ONE `org-health` ORDER FOR AN ORDER THAT HAS WAITED ON A BUSY SESSION TOO LONG, built from what this tick holds, or none. Read BEFORE the
 * delivery, from the last tick's deferral record and this tick's queues, so it goes to `ceo` through the same door as every other health signal and is held
 * for the same two hours. EVERY READ IS A STATED UNKNOWN WHEN REFUSED, NEVER A CLEAR: an unreadable record or roster says so on stderr and raises nothing.
 * @param given the ledger path, the orders already emitted, the backlog, the clock, the log and the standing seats
 * @param given.ledgerPath the delivery ledger's path
 * @param given.emitted the cause keys emitted this tick
 * @param given.backlog the handoff backlog this tick reports
 * @param given.now the instant the stall is measured at
 * @param given.log writes a line of the report
 * @param given.standingSeats the seats that stand, and are never stalled as unknown
 */
export function orderStallOrdersNow({ ledgerPath, emitted, backlog, now = Date.now(), log = (line) => process.stderr.write(line), standingSeats = () => persistentRoles() }: {
        ledgerPath: string; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; now?: number; log?: (line: string) => void;
        standingSeats?: () => string[];
    }) {
  try {
    return orgHealthOrders([stalledOrderReadingOf({ ledgerPath, emitted, backlog, now, standingSeats })]);
  } catch (err) {
    log(`org-health: ${SIGNALS.ORDER_STALLED} UNKNOWN -- ${String((err as any)?.message ?? err).split("\n")[0].slice(0, 160)}; it is not read as clear.\n`);
    return [];
  }
}

function stalledOrderReadingOf({ ledgerPath, emitted, backlog, now, standingSeats }: { ledgerPath: string; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; now: number; standingSeats: () => string[]; }) {
  const deferredSince = readDeferralHistory(`${dirname(ledgerPath)}/wake-deferred`);
  const stalled = stalledOrdersOf({ deferredSince, emitted, backlog, standing: new Set(standingSeats()), now });
  return orderStallReading({ now, stalled });
}
