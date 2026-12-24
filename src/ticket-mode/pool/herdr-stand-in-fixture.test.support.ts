/** The herdr stand-in and the pool started over it that the run tests share. */
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import { createPool } from "../pool.ts";
import { type Queue } from "../queue/queue-entries-and-outcomes.ts";

/**
 * A pool over `queue` whose herdr takes the person's Stop for `key` while a start is in flight, so the Stop lands during the start.
 * @param queue the queue the pool starts its runs from
 * @param key the ticket whose Stop is pressed
 * @param deps the pool's dependencies, without the herdr functions this helper supplies
 */
export function stopDuringStart(queue: Queue, key: string, deps: Omit<Parameters<typeof createPool>[1], "herdr" | "herdrAsync">) {
  let current = queue;
  const store = { get: () => current, set: (next: Queue) => { current = next; } };
  const fakeHerdr = herdr(new Map());
  let pool: ReturnType<typeof createPool>;
  const herdrAsync = async (args: string[]) => { if (args[2] === "agent" && args[3] === "start") pool.stop(key); return fakeHerdr.run(args); };
  pool = createSettledPool(store, { ...deps, herdr: fakeHerdr.run, herdrAsync });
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
export function herdr(status: Map<string, string>, screen: { text: string } = { text: "" }) {
  let opened = 0;
  const stand: StandIn = { status, screen, calls: [], refused: new Set(), reasons: new Map(), refusals: [], extra: [], nextWorkspace: () => (opened += 1) };
  const { calls, refused, reasons, refusals, extra } = stand;
  return { run: (args: string[]): string => answerCall(stand, args), calls, refused, reasons, refusals, extra };
}

/** An agent or a workspace a test adds beside the runs' own. */
type ExtraAgent = { workspace_id: string; label: string; name: string | null; session: string | null; status: string };

type StandIn = {
  readonly status: Map<string, string>;
  readonly screen: { text: string };
  readonly calls: string[][];
  readonly refused: Set<string>;
  readonly reasons: Map<string, string>;
  readonly refusals: string[];
  readonly extra: ExtraAgent[];
  readonly nextWorkspace: () => number;
};

function answerCall(stand: StandIn, args: string[]): string {
  stand.calls.push(args);
  refuseStart(stand, args);
  refuseVerb(stand, args);
  if (args.includes("read")) return stand.screen.text;
  if (args.includes("create")) return openWorkspace(stand);
  if (args.includes("agent") && args.includes("list")) return listAgents(stand);
  if (args.includes("workspace") && args.includes("close")) return closeWorkspace(stand, args[args.indexOf("close") + 1]);
  return args.includes("list") ? listWorkspaces(stand) : OK;
}

const OK = JSON.stringify({ type: "ok" });

function refuseStart({ refusals }: StandIn, args: string[]): void {
  if (!args.includes("agent") || !args.includes("start") || refusals.length === 0) return;
  throw Object.assign(new Error("herdr exited 1"), { stderr: JSON.stringify({ error: { code: refusals.shift(), message: "agent target pane is not an available shell" } }) });
}

function refuseVerb({ refused, reasons }: StandIn, args: string[]): void {
  const refusing = args.find((arg) => refused.has(arg));
  if (refusing !== undefined) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: reasons.get(refusing) ?? "workspace_not_found" } }) });
}

function openWorkspace({ nextWorkspace }: StandIn): string {
  const opened = nextWorkspace();
  return JSON.stringify({ result: { root_pane: { pane_id: `w${opened}:p1` }, workspace: { workspace_id: `w${opened}` } } });
}

function listAgents({ status, extra }: StandIn): string {
  const own = [...status].map(([label, s]) => ({ name: null, workspace_id: `w${label.replace(/\D/g, "")}`, agent_session: { value: `session-${label}` }, agent_status: s }));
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
