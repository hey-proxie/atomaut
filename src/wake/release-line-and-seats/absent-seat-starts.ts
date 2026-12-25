/**
 * The tick's first step for persistent seats: starts each seat the roster marks persistent that herdr does not list, within the tick's start budget.
 */
import { HOME_CHECKOUT, settingsFileFromCheckout } from "../../project/project-config.ts";
import { readAgents, listingIsComplete, absentSeats, herdrReason, agentStartArgs, openPane, closedNote } from "../../agents/herdr-agents.ts";
import { persistentEntries } from "../../project/project-roles.ts";
import type { PersistentEntry } from "../../project/project-roles.types.ts";
import { sessionsFile } from "../seat-reset.ts";
import { defaultRun } from "../exit-and-limits.ts";
import { START_BUDGET_MS, spawnEnvironment, startBudgetOf } from "../pull-request-spawn-orders.ts";
import { seatFirstPrompt, seatStartFlags } from "../../ticket-mode/liaison/seat-launch.ts";

/**
 * THE TICK'S FIRST STEP FOR A PERSISTENT SEAT (#3539): start every seat the roster marks persistent that herdr does not list. A seat that is
 * PRESENT, in any status, gets no write at all -- no prompt, no clear, no second workspace -- because a second start is two seats with one name.
 *
 * IT STARTS NOTHING WHEN IT CANNOT TELL. An unreadable roster or herdr, and a listing that is not the whole org ({@link listingIsComplete}: a
 * partial list reads every seat absent, the failure {@link readAgents}'s own header describes), each become a line and no write; the line
 * repeats on the next tick and `host:check` names the same seat, which is what makes the gate offer it. A seat whose start was refused repeats
 * the same way, and nothing is left half-open.
 *
 * THE STARTS SHARE THE TICK'S START BUDGET (agent-org#1052, the budget agent-org#1025 put on `deliver`). After a herdr restart every seat reads
 * absent, and each `agent start` may wait its whole 30 s, so N seats would hold the `seats` phase for N x 30 s. A seat whose start would BEGIN with the
 * budget spent is left absent and named `SEATS DEFERRED`; the next tick reads it absent again and starts it, so no queue is kept. Only `agent start` itself is timed; the readings and the pane opens around it cost the budget nothing.
 *
 *
 * @param options the seams the starts use, each optional
 * @param options.run the runner of herdr's commands, `defaultRun` by default
 * @param options.env the environment a started seat gets, `spawnEnvironment()` by default
 * @param options.checkout the project checkout a seat's workspace opens in, `HOME_CHECKOUT` by default
 * @param options.sessionsPath the roster file, `sessionsFile()` by default
 * @param options.now the clock, `Date.now` by default
 * @returns one line per seat acted on, deferred or not checked, `[]` when every persistent seat is present
 */
export function startAbsentSeats({ run = defaultRun, env = spawnEnvironment(), checkout = HOME_CHECKOUT, sessionsPath = sessionsFile(), now = Date.now }: { run?: (args: string[]) => string; env?: Record<string, string>; checkout?: string; sessionsPath?: string | URL; now?: () => number; } = {}): string[] {
  const roster = readRoster(sessionsPath);
  if ("notChecked" in roster) return [roster.notChecked];
  const agents = readAgents(run);
  if (agents === null) return ["SEATS NOT CHECKED: herdr could not be asked, so no persistent seat was looked for or started."];
  return startAbsentFrom({ seats: roster.seats, agents, run, env, checkout, now });
}

function readRoster(sessionsPath: string | URL): { seats: PersistentEntry[] } | { notChecked: string } {
  try {
    return { seats: persistentEntries(sessionsPath) };
  } catch (err) {
    return { notChecked: `SEATS NOT CHECKED: the roster could not be read (${herdrReason(err)}), so no persistent seat was looked for.` };
  }
}

function startAbsentFrom({ seats, agents, run, env, checkout, now }: { seats: PersistentEntry[]; agents: NonNullable<ReturnType<typeof readAgents>>; run: (args: string[]) => string; env: Record<string, string>; checkout: string; now: () => number; }): string[] {
  const absent = new Set(absentSeats(seats.map((s) => s.name), agents));
  if (absent.size === 0) return [];
  if (!listingIsComplete(agents)) {
    return [`SEATS NOT STARTED: ${[...absent].join(", ")} read absent, but herdr's listing does not show the standing panes, so it may be partial; `
      + "a start now could be a second seat under one name."];
  }
  const starts = startBudgetOf(now);
  return startEachAbsent({ seats: seats.filter((s) => absent.has(s.name)), starts, run: starts.timed(run), env, checkout });
}

function startEachAbsent({ seats, starts, run, env, checkout }: { seats: PersistentEntry[]; starts: ReturnType<typeof startBudgetOf>; run: (args: string[]) => string; env: Record<string, string>; checkout: string; }): string[] {
  const lines: string[] = [];
  for (const seat of seats) {
    if (starts.hold() !== null) {
      lines.push(`SEATS DEFERRED: ${seat.name} waits for the next tick: this tick's agent starts have used their ${START_BUDGET_MS / 1000} s start budget.`);
      continue;
    }
    lines.push(startSeat(run, seat, { env, checkout }));
  }
  return lines;
}

/**
 * Start ONE absent seat: a workspace labelled with its name in the project checkout, the agent from its brief, and herdr read back that the
 * seat is listed. A start herdr refuses closes the workspace it opened ({@link closedNote}, as {@link openPane} does for its own), because a
 * labelled workspace with no agent is `unknown` to every tick and would make the seat look present while nothing answers.
 *
 *
 *
 * A listing that finds a label absent is never enough on its own, since a second seat under one name is the failure; a second reading narrows the window to the instant of the create but does not close it.
 *
 * @param run the runner of herdr's commands
 * @param entry the roster entry of the seat
 * @param entry.name the seat's name, which its workspace is labelled with
 * @param entry.brief the seat's brief file, which its first prompt is read from
 * @param entry.refusal why the roster refuses the seat, when it does
 * @param entry.launch the rest of the roster entry, whose fields are the seat's start flags
 * @param where the environment and the checkout the seat starts in
 * @param where.env the environment the seat's pane gets
 * @param where.checkout the project checkout the seat's workspace opens in
 * @returns the line the tick prints
 */
function startSeat(run: (args: string[]) => string, { name, brief, refusal, ...launch }: PersistentEntry, { env, checkout }: { env: Record<string, string>; checkout: string; }): string {
  if (refusal !== undefined) return `SEAT NOT STARTED ${name}: ${refusal}`;
  if (brief === undefined) return `SEAT NOT STARTED ${name}: its roster entry names no brief, and a seat is started from its brief.`;
  const absentNow = presentRefusal({ run, name });
  if (absentNow !== null) return absentNow;
  const pane = openPane(run, name, { env: env, cwd: checkout });
  if ("refusal" in pane) return `SEAT NOT STARTED ${name}: ${pane.refusal}`;
  const failed = startAgentOf({ run, name, brief, launch, paneId: pane.pane, workspace: pane.workspace });
  if (failed !== null) return failed;
  return startedLine({ run, name, workspace: pane.workspace, checkout });
}

function startedLine({ run, name, workspace, checkout }: { run: (args: string[]) => string; name: string; workspace: string; checkout: string; }): string {
  const listed = readAgents(run)?.some((a) => a.label === name) === true;
  return listed ? `SEAT STARTED ${name} (workspace ${workspace}, in ${checkout}), and herdr lists it.`
    : `SEAT STARTED ${name} (workspace ${workspace}) but herdr does not list it on read-back: look at the workspace before the next tick, which would start a second.`;
}

function presentRefusal({ run, name }: { run: (args: string[]) => string; name: string; }): string | null {
  const again = readAgents(run);
  if (again === null || !listingIsComplete(again)) return `SEAT NOT STARTED ${name}: herdr's listing could not be confirmed at the moment of the start, so it was left for the next tick.`;
  if (again.some((a) => a.label === name)) return `SEAT NOT STARTED ${name}: herdr lists it on a second reading, so it is present and nothing was written.`;
  return null;
}

function startAgentOf({ run, name, brief, launch, paneId, workspace }: { run: (args: string[]) => string; name: string; brief: string; launch: Parameters<typeof seatStartFlags>[0]; paneId: string; workspace: string; }): string | null {
  try {
    run(agentStartArgs(name, "claude", { pane: paneId, agentTail: [seatFirstPrompt(name, settingsFileFromCheckout(brief)), ...seatStartFlags(launch)] }));
    return null;
  } catch (err) {
    return `SEAT NOT STARTED ${name}: herdr refused to start it (${herdrReason(err)})${closedNote(run, workspace)}`;
  }
}
