import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PROJECT_FILE } from "../../messaging/config/refusal.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { LastTurn } from "./index.types.ts";
import type { SeatFixture } from "./seat.test.support.types.ts";
import { keepLiaisonSeat, LIAISON_FOLDER, liaisonSeatSettled } from "./seat.ts";
import type { AsyncBody, BoardSeatOptions, Cleanup, HerdrRun, HostShape, LastTurnHolder, ListingFailures, ProjectShape, SeatOpening, SeatParts, TestAgentListing, TestWorkspaceListing } from "./seat.types.ts";
import { LIAISON_CONTEXT } from "./seat-transcript.ts";

export const SESSION = "board-x";
export const VOICE = { provider: "voice", liveDelivery: ["liaison"] };
export const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);
/** The seat's last turn every test reads by default: none, so no test reads this machine's own transcripts. A compaction test sets its own. */
const lastTurnOf: LastTurnHolder = { turn: null };
LIAISON_CONTEXT.lastTurn = () => lastTurnOf.turn;

/** Sets the seat's last turn the board reads next to `turn`; null for none. */
export function useLastTurn(turn: LastTurn | null): void {
  lastTurnOf.turn = turn;
}

export const tracker = createFakeTracker();
export const source = { assigned: tracker.assigned, read: tracker.read, download: tracker.download, keywords: tracker.keywords };

/**
 * The text of the host file for a host of the given shape.
 * @param shape what the host file holds
 */
export const hostText = (shape: HostShape): string => JSON.stringify({ clones: {}, ...(shape.project !== undefined && { primary: "app", projects: [{ id: "app", checkout: shape.project }] }), tickets: { port: 4899, herdrSession: SESSION, ...(shape.messaging !== undefined && { messaging: shape.messaging }) } });

/**
 * {@link boardSeat} on a host with a project, whose `project.json` is `project` until a test rewrites it with `setProject`.
 * @param project what the project file holds
 */
export function projectBoard(project: ProjectShape) {
  const checkout = temporaryDirectory("liaison-project-");
  const projectFile = join(checkout, PROJECT_FILE);
  mkdirSync(dirname(projectFile), { recursive: true });
  const setProject = (next: ProjectShape): void => writeFileSync(projectFile, JSON.stringify(next));
  setProject(project);
  return { ...boardSeat({ shape: { project: checkout } }), projectFile, setProject };
}

/**
 * A board's pool context over a recording herdr whose workspaces are `status`, labelled as a test sets them, and a host file the test rewrites with `setHost`. `agentless` are the labels `agent list` leaves out, as herdr does
 * for a workspace whose agent is gone. `advance` moves the clock; `sweep` runs the seat's keeper at the clock now and waits for it.
 * @param options the host file's shape, which defaults to messaging on, and a promise every herdr call waits for, so a test can hold a sweep out
 */
export function boardSeat(options: BoardSeatOptions = {}) {
  let clock = T0;
  const made = poolFixture({ keys: [], tickets: { herdrSession: SESSION }, now: () => clock });
  const shape = options.shape ?? { messaging: VOICE };
  return { ...openSeat(made, { shape, holding: options.holding, now: () => clock }), advance: (ms: number) => { clock += ms; } };
}

function openSeat(made: SeatFixture, seat: SeatOpening) {
  const hostFile = hostFileOf(made, seat.shape);
  const agentless = new Set<string>();
  const trusted: string[] = [];
  const failing: ListingFailures = { listings: [] };
  const context = seatContext(made, { hostFile, herdr: seatHerdr(made, agentless, failing), trusted, holding: seat.holding, now: seat.now });
  return { ...made, ctx: context, hostFile, agentless, trusted, failing, ...seatHandles(made, context, hostFile) };
}

function hostFileOf(made: SeatFixture, shape: HostShape): string {
  const hostFile = join(made.root, "host.json");
  writeFileSync(hostFile, hostText(shape));
  return hostFile;
}

function seatHerdr(made: SeatFixture, agentless: Set<string>, failing: ListingFailures): HerdrRun {
  let listings = 0;
  const countListing = (): void => {
    listings += 1;
    if (failing.listings.includes(listings)) throw new Error("herdr did not answer");
  };
  return (commandArguments: string[]): string => {
    if (commandArguments.includes("workspace") && commandArguments.includes("list")) countListing();
    return commandArguments.includes("agent") && commandArguments.includes("list") ? visibleAgents(made, agentless, commandArguments) : made.herdr.run(commandArguments);
  };
}

function visibleAgents(made: SeatFixture, agentless: Set<string>, commandArguments: string[]): string {
  const answer = JSON.parse(made.herdr.run(commandArguments)) as TestAgentListing;
  const hidden = new Set([...agentless].map((label) => workspaceOf(made, label)));
  return JSON.stringify({ result: { agents: answer.result.agents.filter((agent) => !hidden.has(agent.workspace_id)) } });
}

function workspaceOf(made: SeatFixture, label: string): string {
  const listed = (JSON.parse(made.herdr.run(["--session", SESSION, "workspace", "list"])) as TestWorkspaceListing).result.workspaces;
  return listed.find((workspace) => workspace.label === label)?.workspace_id ?? "";
}

function seatContext(made: SeatFixture, seat: SeatParts): PoolContext {
  const { herdr, holding, trusted } = seat;
  return newPoolContext(made.store, { settings: made.settings, source, ...programStandIns(), hook: { node: "/node", bin: "/tool/versions/v0.273.0/src/bin.ts" }, codeHost: createFakeCodeHost(), herdr, hostFile: seat.hostFile, now: seat.now,
    ...(holding !== undefined && { herdrAsync: async (commandArguments: string[]) => { await holding; return herdr(commandArguments); } }),
    wait: async () => {}, trustDirs: (directories) => { trusted.push(...directories); } });
}

function seatHandles(made: SeatFixture, context: PoolContext, hostFile: string) {
  return {
    calls: (): string[][] => made.herdr.calls.filter((commandArguments) => !commandArguments.includes("list") && !(commandArguments.includes("read") && commandArguments.includes("pane"))),
    closing: made.herdr.closing,
    folder: join(made.settings.stateDir, LIAISON_FOLDER),
    setHost: (next: HostShape) => writeFileSync(hostFile, hostText(next)),
    sweep: async () => {
      keepLiaisonSeat(context);
      await liaisonSeatSettled(context);
    },
  };
}

/**
 * The lines the board's log got while `body` ran (the log is the process's standard error), those of the liaison.
 * @param body what runs while the log is read
 */
export async function logged(body: AsyncBody): Promise<string[]> {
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
export async function finishing(body: AsyncBody, cleanup: Cleanup): Promise<void> {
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
export const writesOf = (calls: readonly string[][]): string[] => calls.map((commandArguments) => commandArguments.slice(2, 4).join(" "));

/**
 * The call that created the seat's workspace, and the one that started its agent.
 * @param calls the argv of each call
 */
export const createOf = (calls: readonly string[][]): string[] => calls.find((commandArguments) => commandArguments[2] === "workspace" && commandArguments[3] === "create") ?? [];
export const startOf = (calls: readonly string[][]): string[] => calls.find((commandArguments) => commandArguments[2] === "agent" && commandArguments[3] === "start") ?? [];
