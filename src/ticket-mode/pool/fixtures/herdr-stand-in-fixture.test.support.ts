/** The herdr stand-in and the pool started over it that the run tests share. */
import { createSettledPool } from "../../pool-settle/pool-settled-fixture.ts";
import { type Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { createPool } from "../pool.ts";
import type { PaneScreen, StandIn } from "./herdr-stand-in-fixture.test.support.types.ts";

/**
 * A pool over `queue` whose herdr takes the person's Stop for `key` while a start is in flight, so the Stop lands during the start.
 * @param queue the queue the pool starts its runs from
 * @param key the ticket whose Stop is pressed
 * @param dependencies the pool's dependencies, without the herdr functions this helper supplies
 */
export function stopDuringStart(queue: Queue, key: string, dependencies: Omit<Parameters<typeof createPool>[1], "herdr" | "herdrAsync">) {
  let current = queue;
  const store = { get: () => current, set: (next: Queue) => { current = next; } };
  const fakeHerdr = herdr(new Map());
  const herdrAsync = async (commandArguments: string[]): Promise<string> => { if (commandArguments[2] === "agent" && commandArguments[3] === "start") pool.stop(key); return fakeHerdr.run(commandArguments); };
  const pool: ReturnType<typeof createPool> = createSettledPool(store, { ...dependencies, herdr: fakeHerdr.run, herdrAsync });
  return { pool, store, fakeHerdr };
}

/**
 * A herdr that opens workspaces and starts agents, and reports each label's status from `status`. A verb in `refused` fails as herdr does.
 * The error codes in `refusals` are what herdr refuses the next agent starts with, in order, as it refuses a pane whose shell is not at its prompt yet; after them starts go through.
 * Two runs can open side by side, so a run's herdr calls are found by its agent name, not by position.
 * @param status the status each label's agent reports, keyed by its label
 * @param screen the pane the herdr reads return from
 * @param screen.text the text the pane shows
 */
export function herdr(status: Map<string, string>, screen?: PaneScreen) {
  let opened = 0;
  const stand: StandIn = { status, screen: screen ?? { text: "" }, calls: [], refused: new Set(), reasons: new Map(), refusals: [], extra: [], nextWorkspace: () => (opened += 1) };
  const { calls, refused, reasons, refusals, extra } = stand;
  return { run: (commandArguments: string[]): string => answerCall(stand, commandArguments), calls, refused, reasons, refusals, extra };
}

function answerCall(stand: StandIn, commandArguments: string[]): string {
  stand.calls.push(commandArguments);
  refuseStart(stand, commandArguments);
  refuseVerb(stand, commandArguments);
  if (commandArguments.includes("read")) return stand.screen.text;
  if (commandArguments.includes("create")) return openWorkspace(stand);
  if (commandArguments.includes("agent") && commandArguments.includes("list")) return listAgents(stand);
  if (commandArguments.includes("workspace") && commandArguments.includes("close")) return closeWorkspace(stand, commandArguments[commandArguments.indexOf("close") + 1]);
  return commandArguments.includes("list") ? listWorkspaces(stand) : OK;
}

const OK = JSON.stringify({ type: "ok" });

function refuseStart({ refusals }: StandIn, commandArguments: string[]): void {
  if (!commandArguments.includes("agent") || !commandArguments.includes("start") || refusals.length === 0) return;
  throw Object.assign(new Error("herdr exited 1"), { stderr: JSON.stringify({ error: { code: refusals.shift(), message: "agent target pane is not an available shell" } }) });
}

function refuseVerb({ refused, reasons }: StandIn, commandArguments: string[]): void {
  const refusing = commandArguments.find((argument) => refused.has(argument));
  if (refusing !== undefined) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: reasons.get(refusing) ?? "workspace_not_found" } }) });
}

function openWorkspace({ nextWorkspace }: StandIn): string {
  const opened = nextWorkspace();
  return JSON.stringify({ result: { root_pane: { pane_id: `w${opened}:p1` }, workspace: { workspace_id: `w${opened}` } } });
}

function listAgents({ status, extra }: StandIn): string {
  const own = [...status].map(([label, s]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` }, agent_status: s }));
  return JSON.stringify({ result: { agents: [...own, ...extra.map((x) => ({ name: x.name, workspace_id: x.workspace_id, agent_session: x.session === null ? undefined : { value: x.session }, agent_status: x.status }))] } });
}

function closeWorkspace({ extra }: StandIn, id: string): string {
  const at = extra.findIndex((x) => x.workspace_id === id);
  if (at !== -1) extra.splice(at, 1);
  return OK;
}

function listWorkspaces({ status, extra }: StandIn): string {
  return JSON.stringify({ result: { workspaces: [...[...status].map(([label, s]) => ({ label, agent_status: s })), ...extra.map((x) => ({ label: x.label, agent_status: x.status, workspace_id: x.workspace_id }))] } });
}
