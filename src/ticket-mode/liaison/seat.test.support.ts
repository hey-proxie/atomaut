import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { type PoolContext, newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { keepLiaisonSeat, LIAISON_CONTEXT, liaisonSeatSettled, LIAISON_FOLDER } from "./seat.ts";
import { programStandIns } from "../pool/program-stand-ins.test.support.ts";

export const SESSION = "board-x";
export const VOICE = { provider: "voice", liveDelivery: ["liaison"] };
export const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);
/** The seat's last turn every test reads by default: none, so no test reads this machine's own transcripts. A compaction test sets its own. */
let lastTurn: { cacheRead: number; model: string } | null = null;
LIAISON_CONTEXT.lastTurn = () => lastTurn;

/** Sets the seat's last turn the board reads next to `turn`; null for none. */
export function useLastTurn(turn: { cacheRead: number; model: string } | null): void {
  lastTurn = turn;
}

export const tracker = createFakeTracker();
export const source = { assigned: tracker.assigned, read: tracker.read, download: tracker.download, keywords: tracker.keywords };

/** What a board's herdr is held by, when a test holds a sweep out. */
export type SeatOptions = Readonly<{ holding?: Promise<void> }>;

/** What a test's host file holds: a ticket-only host's `tickets` block (the session, and `messaging` when it is given), or a host that declares a project. */
export type HostShape = Readonly<{ messaging?: unknown; project?: boolean }>;

/**
 * The text of the host file for a host of the given shape.
 * @param shape what `tickets.messaging` holds, when anything, and whether the host declares a project
 */
export const hostText = (shape: HostShape): string => JSON.stringify({ clones: {}, ...(shape.project === true ? { primary: "app" } : {}), tickets: { port: 4899, herdrSession: SESSION, ...(shape.messaging === undefined ? {} : { messaging: shape.messaging }) } });

/**
 * A board's pool context over a recording herdr whose workspaces are `status`, labelled as a test sets them, and a host file the test rewrites with `setHost`. `agentless` are the labels `agent list` leaves out, as herdr does
 * for a workspace whose agent is gone. `advance` moves the clock; `sweep` runs the seat's keeper at the clock now and waits for it.
 * @param shape the host file's shape
 * @param options a promise every herdr call waits for, so a test can hold a sweep out
 */
export function boardSeat(shape: HostShape = { messaging: VOICE }, options: SeatOptions = {}) {
  let clock = T0;
  const made = poolFixture({ keys: [], tickets: { herdrSession: SESSION }, now: () => clock });
  return { ...openSeat(made, { shape, holding: options.holding, now: () => clock }), advance: (ms: number) => { clock += ms; } };
}

type SeatFixture = ReturnType<typeof poolFixture>;

function openSeat(made: SeatFixture, seat: { shape: HostShape; holding: Promise<void> | undefined; now: () => number }) {
  const hostFile = hostFileOf(made, seat.shape);
  const agentless = new Set<string>();
  const trusted: string[] = [];
  const failing: { listings: number[] } = { listings: [] };
  const ctx = seatContext(made, { hostFile, herdr: seatHerdr(made, agentless, failing), trusted, holding: seat.holding, now: seat.now });
  return { ...made, ctx, hostFile, agentless, trusted, failing, ...seatHandles(made, ctx, hostFile) };
}

function hostFileOf(made: SeatFixture, shape: HostShape): string {
  const hostFile = join(made.root, "host.json");
  writeFileSync(hostFile, hostText(shape));
  return hostFile;
}

function seatHerdr(made: SeatFixture, agentless: Set<string>, failing: { listings: number[] }): (args: string[]) => string {
  let listings = 0;
  const countListing = (): void => {
    listings += 1;
    if (failing.listings.includes(listings)) throw new Error("herdr did not answer");
  };
  return (args: string[]): string => {
    if (args.includes("workspace") && args.includes("list")) countListing();
    return args.includes("agent") && args.includes("list") ? visibleAgents(made, agentless, args) : made.herdr.run(args);
  };
}

function visibleAgents(made: SeatFixture, agentless: Set<string>, args: string[]): string {
  const answer = JSON.parse(made.herdr.run(args)) as { result: { agents: { workspace_id: string }[] } };
  const hidden = new Set([...agentless].map((label) => workspaceOf(made, label)));
  return JSON.stringify({ result: { agents: answer.result.agents.filter((agent) => !hidden.has(agent.workspace_id)) } });
}

function workspaceOf(made: SeatFixture, label: string): string {
  const listed = (JSON.parse(made.herdr.run(["--session", SESSION, "workspace", "list"])) as { result: { workspaces: { label: string; workspace_id: string }[] } }).result.workspaces;
  return listed.find((workspace) => workspace.label === label)?.workspace_id ?? "";
}

function seatContext(made: SeatFixture, seat: { hostFile: string; herdr: (args: string[]) => string; trusted: string[]; holding: Promise<void> | undefined; now: () => number }): PoolContext {
  const { herdr, holding, trusted } = seat;
  return newPoolContext(made.store, { settings: made.settings, source, ...programStandIns(), hook: { node: "/node", bin: "/tool/versions/v0.273.0/src/bin.ts" }, codeHost: createFakeCodeHost(), herdr, hostFile: seat.hostFile, now: seat.now,
    ...(holding === undefined ? {} : { herdrAsync: async (args: string[]) => { await holding; return herdr(args); } }),
    wait: async () => {}, trustDirs: (dirs) => { trusted.push(...dirs); } });
}

function seatHandles(made: SeatFixture, ctx: PoolContext, hostFile: string) {
  return {
    calls: (): string[][] => made.herdr.calls.filter((args) => !args.includes("list") && !(args.includes("read") && args.includes("pane"))),
    closing: made.herdr.closing,
    folder: join(made.settings.stateDir, LIAISON_FOLDER),
    setHost: (next: HostShape) => writeFileSync(hostFile, hostText(next)),
    sweep: async () => {
      keepLiaisonSeat(ctx);
      await liaisonSeatSettled(ctx);
    },
  };
}

/**
 * The lines the board's log got while `body` ran (the log is the process's standard error), those of the liaison.
 * @param body what runs while the log is read
 */
export async function logged(body: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const original = process.stderr.write;
  const capture = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  await finishing(async () => { process.stderr.write = capture; await body(); }, () => { process.stderr.write = original; });
  return lines.join("").split("\n").filter((line) => line.includes("liaison: ")).map((line) => line.replace(/^ticket:serve: /, ""));
}

/**
 * Run `body` and then `cleanup`, however `body` ends.
 * @param body what runs first
 * @param cleanup what runs after it
 */
export async function finishing(body: () => Promise<void>, cleanup: () => void): Promise<void> {
  try {
    await body();
  } finally {
    cleanup();
  }
}

/**
 * The calls that open a workspace, start an agent or close a workspace, as the first words of each after the session.
 * @param calls the argv of each call
 */
export const writesOf = (calls: readonly string[][]): string[] => calls.map((args) => args.slice(2, 4).join(" "));

/**
 * The call that created the seat's workspace, and the one that started its agent.
 * @param calls the argv of each call
 */
export const createOf = (calls: readonly string[][]): string[] => calls.find((args) => args[2] === "workspace" && args[3] === "create") ?? [];
export const startOf = (calls: readonly string[][]): string[] => calls.find((args) => args[2] === "agent" && args[3] === "start") ?? [];
