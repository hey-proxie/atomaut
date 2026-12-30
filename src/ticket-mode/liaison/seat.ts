/**
 * The liaison seat of a host with a board (HEY-104): started by the board when messaging is on, started again when it dies, closed when messaging is off.
 *
 * Nothing else starts a seat for "hey Claude" to reach. The board is the long-running process of the host, with or without a project, and it already owns the host's herdr session (`tickets.herdrSession`), so it keeps the seat:
 * the pool's pass calls {@link keepLiaisonSeat}, which sweeps at most once a minute and does not hold the pass.
 *
 * A sweep does what the host file and herdr say now. Nothing is cached, so turning messaging off closes the seat without a restart of the board:
 *
 * - messaging on, a liaison listed: nothing, whatever its status. A second start is two seats with one name, and this covers a seat left running across a restart of the board.
 * - messaging on, none listed: a workspace left with the label and no agent is closed, then the seat is opened and started.
 * - messaging off, a liaison workspace: closed, a working seat too, because nobody listens for its reply.
 *
 * The seat has the board's tools through `atomaut mcp`, a stdio server the board describes in `<stateDir>/liaison/mcp.json` before each start. The server acts with the person's board key and refuses to start under
 * `ATOMAUT_TICKET` (`startRefusal`), so the seat has no ticket variable, and it works in a folder of its own outside every ticket worktree, where no ticket hook is installed.
 *
 * A listing that shows no `ceo` is not partial here. A ticket host's session never holds one, so this sweep asks for what it can have: herdr
 * answered, twice (the second reading is the write's own, as `startSeat`'s is), and shows no liaison that is alive.
 * @module
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ListedAgent } from "../../agents/herdr-agents.ts";
import { herdrRefusal, readAgentsAsync } from "../../agents/herdr-agents.ts";
import { openPaneAsync } from "../../herdr-agents/open-pane.ts";
import { closedNoteAsync } from "../../herdr-agents/close-workspace.ts";
import { agentStartArguments } from "../../herdr-agents/agent-start.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { HerdrCall, OpenedPane, SeatPlace, ShippedRoster, ShippedSeat } from "./seat.types.ts";
import { startAgent } from "./seat/agent-start.ts";
import { liaisonAssistantFlags, liaisonFirstPrompt } from "./seat/assistant.ts";
import { IdleCompaction } from "./seat/compaction.ts";
import { livenessOf } from "./seat/listing.ts";
import { LIAISON_SEAT } from "./seat/name.ts";
import { LIAISON_ROSTER } from "./seat/roster.ts";
import { liaisonMcpConfig, liaisonPaneEnvironment, liaisonTierOf } from "./seat/start-line.ts";
import { readHost, wantedSeat } from "./seat-host.ts";
import { seatStartFlags } from "./seat-launch.ts";
import { continueFlags, keepStyleNote } from "./seat-memory.ts";

/** The least time between two sweeps: the pool's pass runs every 30 s, and a seat that keeps dying is started again at most once a minute, each time said in the log. */
export const LIAISON_EVERY_MS = 60_000;

/** The seat's folder under the state directory: not a ticket's worktree, so no ticket hook applies there. */
export const LIAISON_FOLDER = "liaison";

/** How long one of herdr's reads or closes is waited for, in ms. */
const READ_MS = 30_000;

const keepers = new WeakMap<PoolContext, SeatKeeper>();

/**
 * Keep the seat of the board `context` belongs to: a sweep, begun beside the pass and not awaited by it, at most once every {@link LIAISON_EVERY_MS} and never while the last one is still out. It never throws; a sweep that
 * fails says so in the log. {@link liaisonSeatSettled} waits for it. A board with no host file is left alone.
 * @param context the board's pool context
 */
export function keepLiaisonSeat(context: PoolContext): void {
  keeperOf(context)?.keep();
}

/**
 * Settles when the sweep the board began has ended.
 * @param context the board's pool context
 */
export const liaisonSeatSettled = (context: PoolContext): Promise<void> => keepers.get(context)?.settled() ?? Promise.resolve();

/** What the board keeps of the seat of `context`, made at its first pass; none for a board with no host file. */
function keeperOf(context: PoolContext): SeatKeeper | null {
  const { hostFile } = context;
  if (hostFile === undefined || hostFile === "") return null;
  const held = keepers.get(context) ?? new SeatKeeper(context, hostFile);
  keepers.set(context, held);
  return held;
}

/** The seat of one board: when it was swept last, the sweep still out, and the line said last for a condition that repeats, so it is said once per change. */
class SeatKeeper {
  #sweptAt: number | null = null;
  #last: string | null = null;
  #running: Promise<void> | null = null;
  readonly #call: HerdrCall;
  readonly #ctx: PoolContext;
  readonly #hostFile: string;
  readonly #session: string;
  readonly #folder: string;
  readonly #compaction: IdleCompaction;

  constructor(context: PoolContext, hostFile: string) {
    this.#ctx = context;
    this.#hostFile = hostFile;
    this.#session = context.settings.herdrSession;
    this.#folder = join(context.settings.stateDir, LIAISON_FOLDER);
    this.#call = (commandArguments, options) => context.herdrCall(commandArguments, READ_MS, options);
    this.#compaction = new IdleCompaction({ context, call: this.#call, session: this.#session, folder: this.#folder, say: (line) => this.#say(line) });
  }

  /** Settles when the sweep begun last has ended. */
  settled(): Promise<void> {
    return this.#running ?? Promise.resolve();
  }

  /** Begin a sweep unless one is out or the last was less than a minute ago. */
  keep(): void {
    if (this.#running !== null || !this.#due()) return;
    this.#running = this.#watch();
  }

  /** The sweep, its failure said in the log, and the sweep marked as out no longer. */
  async #watch(): Promise<void> {
    const swept = await attemptAsync(() => this.#sweep());
    this.#running = null;
    if (!swept.ok) log(`liaison: the sweep failed: ${messageOf(swept.error).split("\n", 1)[0]}`);
  }

  /** Whether a minute has passed since the last sweep, which this one then is. */
  #due(): boolean {
    const now = this.#ctx.now();
    const isDue = this.#sweptAt === null || now - this.#sweptAt >= LIAISON_EVERY_MS;
    if (isDue) this.#sweptAt = now;
    return isDue;
  }

  /** One sweep: what the host file wants of the seat, against what herdr lists. */
  async #sweep(): Promise<void> {
    const wanted = wantedSeat(this.#hostFile);
    if (wanted.kind === "unreadable") return;
    if (wanted.kind === "refused") this.#say(`liaison: messaging is off, because its setting is refused: ${wanted.why}`);
    const seat = await this.#listed();
    if (seat === null) return;
    if (wanted.kind === "on") await this.#keepRunning(seat);
    else await this.#closeAll(seat, "messaging is off");
  }

  /** The workspaces herdr lists with the seat's label, or null (said) when herdr could not be asked. */
  async #listed(): Promise<ListedAgent[] | null> {
    const agents = await this.#agents();
    if (agents === null) this.#say("liaison: not checked: herdr could not be asked, so the seat was neither started nor closed");
    return agents === null ? null : agents.filter((agent) => agent.label === LIAISON_SEAT);
  }

  /** Every workspace herdr lists in the host's session, or null when it cannot be asked. */
  #agents(): Promise<ListedAgent[] | null> {
    return readAgentsAsync({ run: this.#call, session: this.#session, say: () => {} });
  }

  /**
   * Leave a running seat alone, and start one that is not.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async #keepRunning(seat: readonly ListedAgent[]): Promise<void> {
    const alive = await livenessOf({ call: this.#call, session: this.#session }, seat);
    if (alive === null) this.#say("liaison: not checked: herdr's agent list could not be read, so a seat that may be running was left alone");
    else if (alive) await this.#compactIfIdle(seat);
    else await this.#start(seat);
  }

  /**
   * A running seat has nothing wrong to say any more, and is compacted when it has sat idle long enough.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async #compactIfIdle(seat: readonly ListedAgent[]): Promise<void> {
    this.#last = null;
    await this.#compaction.whenIdle(seat);
  }

  /** Start the seat in its own workspace, after closing the workspaces `stale` that were left with its label and no agent. Every refusal is said and leaves nothing half open. */
  async #start(stale: readonly ListedAgent[]): Promise<void> {
    if (!(await this.#confirmedAbsent())) return;
    const launch = this.#launch();
    if (typeof launch === "string") return this.#say(`liaison: not started: ${launch}`);
    if (!(await this.#closeAll(stale, "it has no agent"))) return;
    const opened = await openPaneAsync(this.#call, LIAISON_SEAT, { env: liaisonPaneEnvironment(this.#hostFile), cwd: this.#folder, session: this.#session, tmpBase: this.#ctx.runTmpBase, ...(this.#ctx.memory !== undefined && { memory: this.#ctx.memory }) });
    if ("refusal" in opened) return this.#say(`liaison: not started: ${opened.refusal}`);
    await this.#launchIn(opened, launch, stale);
  }

  /** The second reading at the write: one listing finding the seat absent is not enough, and a second seat under one name is the failure. */
  async #confirmedAbsent(): Promise<boolean> {
    const again = await this.#agents();
    if (again === null) return this.#refused("liaison: not started: herdr's listing could not be confirmed at the moment of the start, so it was left for the next sweep");
    const present = again.some((agent) => agent.label === LIAISON_SEAT && agent.paneless !== true && agent.status !== "unknown");
    return present ? this.#refused("liaison: not started: herdr lists it on a second reading, so it is present and nothing was written") : true;
  }

  /**
   * What follows `claude` on the start line, with the seat's folder made, trusted (Claude Code asks about a folder with no record, and nobody answers) and holding `mcp.json` (written before each start, so it names the
   * host file now in force); or the sentence that says why not. The prompt goes first and `--mcp-config` before the seat's flags, because `--disallowedTools` takes a list and must stay the last.
   */
  #launch(): string[] | string {
    try {
      return preparedLaunch({ context: this.#ctx, hostFile: this.#hostFile, folder: this.#folder });
    } catch (error) {
      return messageOf(error).split("\n", 1)[0];
    }
  }

  /**
   * Start Claude in the pane just opened and say so; a start herdr refused closes the workspace it opened.
   * @param opened the workspace and pane `workspace create` answered
   * @param launch what follows `claude` on the start line
   * @param stale the workspaces of a seat that died, which this replaces; none for a first start
   */
  async #launchIn(opened: OpenedPane, launch: readonly string[], stale: readonly ListedAgent[]): Promise<void> {
    const refused = await startAgent(this.#ctx, agentStartArguments(LIAISON_SEAT, "claude", { pane: opened.pane, agentTail: [...launch], session: this.#session }));
    if (refused !== null && !(await this.#listedUp())) return this.#say(`liaison: not started: herdr refused to start it (${herdrRefusal(refused)})${await closedNoteAsync(this.#call, opened.workspace, { session: this.#session })}`);
    const where = `in workspace ${opened.workspace} (session ${this.#session})`;
    this.#done(stale.length > 0 ? `liaison: started again ${where}` : `liaison: started ${where}`);
  }

  /** Whether herdr lists the seat with an agent in it: a start can outlast its timeout and still succeed. */
  async #listedUp(): Promise<boolean> {
    const agents = await this.#agents();
    const listed = agents?.find((agent) => agent.label === LIAISON_SEAT);
    return listed !== undefined && listed.status !== "unknown";
  }

  /**
   * Close each workspace of `seat`, for `why`. A close herdr refuses is said and the next is still tried. True when every one is closed, so a start that follows never leaves a second workspace under the label.
   * @param seat the workspaces to close
   * @param why what is said of each close
   */
  async #closeAll(seat: readonly ListedAgent[], why: string): Promise<boolean> {
    let isAllClosed = true;
    for (const agent of seat) isAllClosed = (await this.#close(agent, why)) && isAllClosed;
    return isAllClosed;
  }

  /**
   * Close the workspace of `agent`, and say it.
   * @param agent the listed workspace
   * @param why what is said of the close
   * @returns whether the workspace is closed
   */
  async #close(agent: ListedAgent, why: string): Promise<boolean> {
    const { workspace, status } = agent;
    if (workspace === undefined) return this.#refused("liaison: a workspace labelled liaison has no id in herdr's listing, so it was not closed");
    const refusal = await this.#closing(workspace);
    if (refusal === null) this.#done(`liaison: closed workspace ${workspace} (session ${this.#session}, it was ${status}): ${why}`);
    else this.#say(`liaison: could not close workspace ${workspace}: ${refusal}`);
    return refusal === null;
  }

  /** Close `workspace`: null when herdr did, else the first line of what it refused with. */
  async #closing(workspace: string): Promise<string | null> {
    try {
      await this.#call(["--session", this.#session, "workspace", "close", workspace]);
      return null;
    } catch (error) {
      return messageOf(error).split("\n", 1)[0];
    }
  }

  /** Say `line` in the board's log when it is not the line said last: a condition that holds for hours is one line, not one a minute. */
  #say(line: string): void {
    if (this.#last === line) return;
    this.#last = line;
    log(line);
  }

  /** Say `line`, which is something done (a start, a close), every time. */
  #done(line: string): void {
    this.#last = null;
    log(line);
  }

  /** Say `line` as the reason a start did not go on, and answer false. */
  #refused(line: string): false {
    this.#say(line);
    return false;
  }
}

/** The seat's `folder` made and trusted through `context`, `mcp.json` written naming `hostFile`, and the start line's tail. Throws when any of that cannot be done. */
export function preparedLaunch({ context, hostFile, folder }: SeatPlace): string[] {
  const { entry, brief } = shippedSeat();
  const host = readHost(hostFile);
  const seat = { ...entry, ...liaisonTierOf(host) };
  mkdirSync(folder, { recursive: true });
  context.trustDirs([folder]);
  const mcp = join(folder, "mcp.json");
  writeFileSync(mcp, `${JSON.stringify(liaisonMcpConfig(hostFile), null, 2)}\n`);
  keepStyleNote(folder, host);
  return [liaisonFirstPrompt(brief, host), "--mcp-config", mcp, ...continueFlags(folder), ...liaisonAssistantFlags(host), ...seatStartFlags(seat)];
}

/** The shipped roster's entry for the seat, and the path of the brief beside it. Throws when the file is not what the tool ships. */
export function shippedSeat(): ShippedSeat {
  const { live } = JSON.parse(readFileSync(LIAISON_ROSTER, "utf8")) as ShippedRoster;
  const entry = live.find(({ name }) => name === LIAISON_SEAT);
  if (entry?.brief === undefined) throw new Error(`the shipped roster ${LIAISON_ROSTER} names no brief for ${LIAISON_SEAT}`);
  return { entry, brief: join(dirname(LIAISON_ROSTER), entry.brief) };
}
