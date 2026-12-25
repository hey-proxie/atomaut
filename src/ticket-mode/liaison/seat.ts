/**
 * The liaison seat of a ticket-only host (HEY-104): started by the board when messaging is on, started again when it dies, closed when messaging is off.
 *
 * A ticket-only host has no `work-tick`. In row mode the liaison comes from the project's roster and `startAbsentSeats` starts it each tick; a host with a `tickets` block, no `primary` and no projects has no roster,
 * no brief and no tick, so nothing started a seat for "hey Claude" to reach. The board is the long-running process there, and it already owns the host's herdr session (`tickets.herdrSession`), so it keeps the seat:
 * the pool's pass calls {@link keepLiaisonSeat}, which sweeps at most once a minute and does not hold the pass.
 *
 * A sweep does what the host file and herdr say now. Nothing is cached, so turning messaging off closes the seat without a restart of the board:
 *
 * - messaging on, a liaison listed: nothing, whatever its status. A second start is two seats with one name, and this covers a seat left running across a restart of the board.
 * - messaging on, none listed: a workspace left with the label and no agent is closed, then the seat is opened and started.
 * - messaging off, a liaison workspace: closed, a working seat too, because nobody listens for its reply.
 * - a host with a project: nothing, and no herdr call. The row-mode tick owns the liaison there.
 *
 * The seat has the board's tools through `atomaut mcp`, a stdio server the board describes in `<stateDir>/liaison/mcp.json` before each start. The server acts with the person's board key and refuses to start under
 * `ATOMAUT_TICKET` (`startRefusal`), so the seat has no ticket variable, and it works in a folder of its own outside every ticket worktree, where no ticket hook is installed.
 *
 * A listing that shows no `ceo` is not partial here. Row mode's `listingIsComplete` asks for the org's two standing panes, which a ticket host's session never holds, so this sweep asks for what it can have: herdr
 * answered, twice (the second reading is the write's own, as `startSeat`'s is), and shows no liaison that is alive.
 * @module
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentStartArguments, closedNoteAsync, herdrRefusal, openPaneAsync, readAgentsAsync, rootPaneOf, type ListedAgent } from "../../agents/herdr-agents.ts";
import { MCP_SERVER_NAME } from "../../mcp/tool-names.ts";
import { parseTicketHostMessaging } from "../../messaging/config.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { paneShellNotReady } from "../pool-start/pool-start.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { hasTicketOnlyShape } from "../settings/ticket-only-shape.ts";
import { compactThresholdFor } from "../seat-prompt/compact-threshold.ts";
import { LIAISON_CONTEXT, LIAISON_IDLE_BEFORE_COMPACT_MS } from "./seat-transcript.ts";
export { LIAISON_CONTEXT, LIAISON_IDLE_BEFORE_COMPACT_MS } from "./seat-transcript.ts";
import { seatFirstPrompt, seatStartFlags } from "./seat-launch.ts";
import { continueFlags, keepStyleNote } from "./seat-memory.ts";

/** The seat's name: its workspace's label and its agent's name, and the recipient `messaging/converse.ts` addresses (`RECIPIENT`; a test pins the two together). */
export const LIAISON_SEAT = "liaison";

/** The least time between two sweeps: the pool's pass runs every 30 s, and a seat that keeps dying is started again at most once a minute, each time said in the log. */
export const LIAISON_EVERY_MS = 60_000;


/** The roster the tool ships for a ticket-only host, and the brief it names, beside this file. */
export const LIAISON_ROSTER = fileURLToPath(new URL("./sessions.json", import.meta.url));

/** The seat's folder under the state directory: not a ticket's worktree, so no ticket hook applies there. */
export const LIAISON_FOLDER = "liaison";

/** How long one of herdr's reads or closes is waited for, in ms. */
const READ_MS = 30_000;

/** How long `agent start` is waited for: herdr waits on Claude's start, and a slow one has been measured past 30 s. */
const START_MS = 90_000;

/** herdr refuses an agent start until the new pane's shell is at its prompt: the start is tried again this often, this many times. */
const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;

const keepers = new WeakMap<PoolContext, SeatKeeper>();

/**
 * Keep the seat of the board `ctx` belongs to: a sweep, begun beside the pass and not awaited by it, at most once every {@link LIAISON_EVERY_MS} and never while the last one is still out. It never throws; a sweep that
 * fails says so in the log. {@link liaisonSeatSettled} waits for it. A board with no host file is left alone.
 * @param ctx the board's pool context
 */
export function keepLiaisonSeat(ctx: PoolContext): void {
  keeperOf(ctx)?.keep();
}

/**
 * Settles when the sweep the board began has ended.
 * @param ctx the board's pool context
 */
export const liaisonSeatSettled = (ctx: PoolContext): Promise<void> => keepers.get(ctx)?.settled() ?? Promise.resolve();

/** What the board keeps of the seat of `ctx`, made at its first pass; none for a board with no host file. */
function keeperOf(ctx: PoolContext): SeatKeeper | null {
  const { hostFile } = ctx;
  if (hostFile === undefined || hostFile === "") return null;
  const held = keepers.get(ctx) ?? new SeatKeeper(ctx, hostFile);
  keepers.set(ctx, held);
  return held;
}

/** What the host file says of the seat: wanted, not wanted, not a ticket host's business, unreadable, or messaging set so that its reader refuses it (read as off). */
type Wanted = Readonly<{ kind: "on" | "off" | "project" | "unreadable" }> | Readonly<{ kind: "refused"; why: string }>;

/** The seat of one board: when it was swept last, the sweep still out, and the line said last for a condition that repeats, so it is said once per change. */
class SeatKeeper {
  #sweptAt: number | null = null;
  #last: string | null = null;
  #running: Promise<void> | null = null;
  #idleSince: number | null = null;
  readonly #call: (args: string[]) => Promise<string>;
  readonly #ctx: PoolContext;
  readonly #hostFile: string;
  readonly #session: string;
  readonly #folder: string;

  constructor(ctx: PoolContext, hostFile: string) {
    this.#ctx = ctx;
    this.#hostFile = hostFile;
    this.#session = ctx.settings.herdrSession;
    this.#folder = join(ctx.settings.stateDir, LIAISON_FOLDER);
    this.#call = (args) => ctx.herdrCall(args, READ_MS);
  }

  /** Settles when the sweep begun last has ended. */
  settled(): Promise<void> {
    return this.#running ?? Promise.resolve();
  }

  /** Begin a sweep unless one is out or the last was less than a minute ago. */
  keep(): void {
    if (this.#running !== null || !this.#due()) return;
    this.#running = this.#sweep()
      .catch((err: unknown) => { log(`liaison: the sweep failed: ${messageOf(err).split("\n")[0]}`); })
      .finally(() => { this.#running = null; });
  }

  /** Whether a minute has passed since the last sweep, which this one then is. */
  #due(): boolean {
    const now = this.#ctx.now();
    const due = this.#sweptAt === null || now - this.#sweptAt >= LIAISON_EVERY_MS;
    if (due) this.#sweptAt = now;
    return due;
  }

  /** One sweep: what the host file wants of the seat, against what herdr lists. */
  async #sweep(): Promise<void> {
    const wanted = wantedSeat(this.#hostFile);
    if (wanted.kind === "project" || wanted.kind === "unreadable") return;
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
    return readAgentsAsync(this.#call, { session: this.#session, say: () => {} });
  }

  /**
   * Leave a running seat alone, and start one that is not.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async #keepRunning(seat: readonly ListedAgent[]): Promise<void> {
    const alive = await this.#alive(seat);
    if (alive === null) this.#say("liaison: not checked: herdr's agent list could not be read, so a seat that may be running was left alone");
    else if (alive) await this.#compactWhenIdle(seat);
    else await this.#start(seat);
  }

  /**
   * Compact a running seat that has sat idle for {@link LIAISON_IDLE_BEFORE_COMPACT_MS} and whose last turn is over {@link compactThresholdFor} its model, so the compaction is not left for the
   * next order to wait behind. Said once, and a refusal said too.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async #compactWhenIdle(seat: readonly ListedAgent[]): Promise<void> {
    this.#last = null;
    if (!this.#idleLongEnough(seat)) return;
    const turn = LIAISON_CONTEXT.lastTurn(this.#folder);
    if (turn === null || turn.cacheRead <= compactThresholdFor(turn.model)) return;
    this.#idleSince = null;
    const workspace = seat.find((agent) => agent.paneless !== true && agent.workspace !== undefined)?.workspace;
    if (workspace !== undefined) await this.#compact(rootPaneOf(workspace), turn.cacheRead);
  }

  /** Whether the `seat` (the workspaces herdr lists with its label) has been idle, at every sweep, for {@link LIAISON_IDLE_BEFORE_COMPACT_MS}. */
  #idleLongEnough(seat: readonly ListedAgent[]): boolean {
    const idle = seat.some((agent) => agent.paneless !== true && (agent.status === "idle" || agent.status === "done"));
    if (!idle) this.#idleSince = null;
    else this.#idleSince ??= this.#ctx.now();
    return this.#idleSince !== null && this.#ctx.now() - this.#idleSince >= LIAISON_IDLE_BEFORE_COMPACT_MS;
  }

  /** Send the seat in `pane` `/compact`, saying so with `tokens`, its last cache read; a refusal is said and left for the next sweep. Herdr is asked by pane: it answers `agent_not_found` to a name. */
  async #compact(pane: string, tokens: number): Promise<void> {
    try {
      await this.#call(["--session", this.#session, "agent", "prompt", pane, "/compact"]);
      log(`liaison: compacted while idle, at ${tokens} tokens (session ${this.#session})`);
    } catch (err) {
      this.#say(`liaison: not compacted: ${herdrRefusal(err)}`);
    }
  }

  /**
   * Whether a liaison is running, or null when that cannot be told. A workspace whose pane herdr no longer has is ended. One listed in any status but `unknown` has an agent in it. One that reads `unknown` is a
   * workspace with no agent, or an agent herdr cannot classify: `agent list` says which.
   * @param seat the workspaces herdr lists with the seat's label
   */
  async #alive(seat: readonly ListedAgent[]): Promise<boolean | null> {
    const standing = seat.filter((agent) => agent.paneless !== true);
    if (standing.some((agent) => agent.status !== "unknown")) return true;
    if (standing.length === 0) return false;
    const housed = await this.#housed();
    return housed === null ? null : standing.some(({ workspace }) => workspace !== undefined && housed.has(workspace));
  }

  /** The workspaces `herdr agent list` shows an agent in; null when herdr cannot be asked or does not answer a list. */
  async #housed(): Promise<Set<string> | null> {
    try {
      return housedWorkspaces(JSON.parse(await this.#call(["--session", this.#session, "agent", "list"])));
    } catch {
      return null;
    }
  }

  /** Start the seat in its own workspace, after closing the workspaces `stale` that were left with its label and no agent. Every refusal is said and leaves nothing half open. */
  async #start(stale: readonly ListedAgent[]): Promise<void> {
    if (!(await this.#confirmedAbsent())) return;
    const launch = this.#launch();
    if (typeof launch === "string") return this.#say(`liaison: not started: ${launch}`);
    if (!(await this.#closeAll(stale, "it has no agent"))) return;
    const opened = await openPaneAsync(this.#call, LIAISON_SEAT, { env: liaisonPaneEnv(this.#hostFile), cwd: this.#folder, session: this.#session, tmpBase: this.#ctx.runTmpBase });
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
      return this.#prepared();
    } catch (err) {
      return messageOf(err).split("\n")[0];
    }
  }

  /** The folder made and trusted, `mcp.json` written, and the start line's tail. Throws when any of that cannot be done. */
  #prepared(): string[] {
    const { entry, brief } = shippedSeat();
    const host = readHost(this.#hostFile);
    const seat = { ...entry, ...liaisonTierOf(host) };
    mkdirSync(this.#folder, { recursive: true });
    this.#ctx.trustDirs([this.#folder]);
    const mcp = join(this.#folder, "mcp.json");
    writeFileSync(mcp, `${JSON.stringify(liaisonMcpConfig(this.#hostFile), null, 2)}\n`);
    keepStyleNote(this.#folder, host);
    return [liaisonFirstPrompt(brief, host), "--mcp-config", mcp, ...continueFlags(this.#folder), ...liaisonAssistantFlags(host), ...seatStartFlags(seat)];
  }

  /**
   * Start Claude in the pane just opened and say so; a start herdr refused closes the workspace it opened.
   * @param opened the workspace and pane `workspace create` answered
   * @param launch what follows `claude` on the start line
   * @param stale the workspaces of a seat that died, which this replaces; none for a first start
   */
  async #launchIn(opened: OpenedPane, launch: readonly string[], stale: readonly ListedAgent[]): Promise<void> {
    const refused = await this.#startAgent(agentStartArguments(LIAISON_SEAT, "claude", { pane: opened.pane, agentTail: [...launch], session: this.#session }));
    if (refused !== null && !(await this.#listedUp())) return this.#say(`liaison: not started: herdr refused to start it (${herdrRefusal(refused)})${await closedNoteAsync(this.#call, opened.workspace, { session: this.#session })}`);
    const where = `in workspace ${opened.workspace} (session ${this.#session})`;
    this.#done(stale.length > 0 ? `liaison: started again ${where}` : `liaison: started ${where}`);
  }

  /** Run herdr's `agent start` for `args`, trying again while the pane's shell is not ready. Null when it started; else what herdr refused with. */
  async #startAgent(args: string[]): Promise<unknown> {
    let refused = await this.#tryStart(args);
    for (let attempt = 1; refused !== null && paneShellNotReady(refused) && attempt < SHELL_TRIES; attempt++) {
      await this.#ctx.wait(SHELL_TRY_MS);
      refused = await this.#tryStart(args);
    }
    return refused;
  }

  /**
   * One `agent start`: null when herdr started it, else what it refused with.
   * @param args the arguments of the start
   */
  async #tryStart(args: string[]): Promise<unknown> {
    try {
      await this.#ctx.herdrAsync(args, START_MS);
      return null;
    } catch (err) {
      return err;
    }
  }

  /** Whether herdr lists the seat with an agent in it: a start can outlast its timeout and still succeed. */
  async #listedUp(): Promise<boolean> {
    const listed = (await this.#agents())?.find((agent) => agent.label === LIAISON_SEAT);
    return listed !== undefined && listed.status !== "unknown";
  }

  /**
   * Close each workspace of `seat`, for `why`. A close herdr refuses is said and the next is still tried. True when every one is closed, so a start that follows never leaves a second workspace under the label.
   * @param seat the workspaces to close
   * @param why what is said of each close
   */
  async #closeAll(seat: readonly ListedAgent[], why: string): Promise<boolean> {
    let allClosed = true;
    for (const agent of seat) allClosed = (await this.#close(agent, why)) && allClosed;
    return allClosed;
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
    } catch (err) {
      return messageOf(err).split("\n")[0];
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

/**
 * Whether the host file at `hostFile` asks for the seat. Messaging is on when `tickets.messaging` is set and enabled; a host that sets none, or switches it off, has not asked. A key its reader refuses is off, and says
 * why. An unreadable host file is not read as off: the seat is left as it is. Read each time, never cached.
 */
function wantedSeat(hostFile: string): Wanted {
  const host = readHost(hostFile);
  if (host === null) return { kind: "unreadable" };
  return hasTicketOnlyShape(host) ? messagingWanted(host, hostFile) : { kind: "project" };
}

/** A host file parsed, which may hold a `tickets` block. */
type ParsedHost = { tickets?: unknown };

/** The parsed host file at `hostFile`, or null when it cannot be read or parsed. */
function readHost(hostFile: string): ParsedHost | null {
  try {
    return JSON.parse(readFileSync(hostFile, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Whether the ticket-only host `host`, already parsed from `hostFile`, has messaging on. The file is read once for the whole decision: a file rewritten between two reads must not read as a refused key and close a live seat.
 * @param host the parsed host file
 * @param hostFile the host file's path, which a refusal names
 */
function messagingWanted(host: ParsedHost, hostFile: string): Wanted {
  try {
    return Object.hasOwn(host.tickets as object, "messaging") && parseTicketHostMessaging(host, hostFile).enabled ? { kind: "on" } : { kind: "off" };
  } catch (err) {
    return { kind: "refused", why: messageOf(err).split("\n")[0] };
  }
}

/** The workspaces `answer`, herdr's `agent list`, shows an agent in, by the workspace id or the id its pane `<workspace>:<pane>` carries; null when it is not a list. */
function housedWorkspaces(answer: unknown): Set<string> | null {
  const agents = (answer as { result?: { agents?: unknown } } | null)?.result?.agents;
  return Array.isArray(agents) ? new Set(agents.flatMap(workspaceIdsOf)) : null;
}

/**
 * The ids of the workspace one row of `agent list` names, by its `workspace_id` and by its pane.
 * @param agent one row of the list
 */
function workspaceIdsOf(agent: { workspace_id?: unknown; pane_id?: unknown } | null): string[] {
  const ids = [agent?.workspace_id, String(agent?.pane_id ?? "").split(":")[0]];
  return ids.filter((id): id is string => typeof id === "string" && id !== "");
}

/** The workspace and pane herdr opened for the seat. */
type OpenedPane = { pane: string; workspace: string };

/** One entry of the shipped roster. */
type RosterEntry = { name: string; brief?: string; model?: string; effort?: string; autocompact?: number };

/** The words a `tickets.liaison` value may hold for the seat's model and effort: what `claude --model` and `--effort` take, and nothing that could carry another flag. */
const TIER_WORD = /^[a-z0-9][a-z0-9.-]*$/;

/**
 * The seat's `model` and `effort` from the host file's `tickets.liaison`, each only when it is one {@link TIER_WORD}: a voice host may run its liaison on a faster tier, so a spoken question is answered in a
 * second and not in a Sonnet turn. Nothing, or a value that is not a word, keeps the shipped defaults. A change takes effect when the seat is next started.
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonTierOf(host: ParsedHost | null): { model?: string; effort?: string } {
  const tickets = host?.tickets as { liaison?: { model?: unknown; effort?: unknown } } | undefined;
  const tier = tickets?.liaison ?? {};
  const word = (value: unknown): value is string => typeof value === "string" && TIER_WORD.test(value);
  return { ...(word(tier.model) ? { model: tier.model } : {}), ...(word(tier.effort) ? { effort: tier.effort } : {}) };
}

/** The brief beside the roster that widens the seat into the person's assistant, read when `tickets.liaison.assistant` is on. */
export const LIAISON_ASSISTANT_BRIEF = join(dirname(LIAISON_ROSTER), "assistant.md");

/**
 * The flags an assistant liaison adds: `--chrome`, so the Claude in Chrome tools are there. None for a liaison that is not one. They go before the seat's own flags, which end with the list `--disallowedTools` takes.
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonAssistantFlags(host: ParsedHost | null): string[] {
  return isLiaisonAssistant(host) ? ["--chrome"] : [];
}

/**
 * What the seat is told when it starts: the seat's first prompt, and for an assistant liaison, the brief that widens it ({@link LIAISON_ASSISTANT_BRIEF}) to read next.
 * @param brief the path of the seat's brief
 * @param host the parsed host file, or null when it could not be read
 */
export function liaisonFirstPrompt(brief: string, host: ParsedHost | null): string {
  const first = seatFirstPrompt(LIAISON_SEAT, brief);
  return isLiaisonAssistant(host) ? `${first} ${ASSISTANT_START_LINE}` : first;
}

/** What an assistant seat's start prompt adds, and only that: herdr types the start command as ONE shell line, which a terminal caps at {@link TERMINAL_LINE_BYTES} (2026-12-17: 1689 bytes, no start). */
export const ASSISTANT_START_LINE = "Then read `assistant.md` beside it: on this host you are also the person's assistant on their Mac. Its write rule, and its step before your first reply, hold from your first message.";

/** The longest line a macOS terminal takes in canonical mode (`MAX_CANON`). */
export const TERMINAL_LINE_BYTES = 1024;

/** An assistant seat's rule for every write, quoted word for word in its brief (2026-12-17: it may do anything, never without a yes). */
export const ASSISTANT_WRITES_ASK_FIRST = "You may make any write, including changing a ticket and messaging someone else. A write the person asked for (\"comment and cancel it\", \"assign it back to Anita\") is already their yes: do it, then say in one line what you did. Ask first, saying exactly what you will do and where, only for a write they did not ask for, and read out a message to someone else before sending it, unless they gave you its words; then act only on their yes. Reading, opening and looking need no yes: when you are working through a list with the person, once they have said what to do with one item and you have done it, open the next and tell them about it, without asking whether to. Telling them about an item is not doing it: then wait for their call, however long they take, and never move on by yourself. When they spoke to you, your written answer after the spoken reply is one short line: they are listening, not reading. Never push, merge or reveal a secret.";

/** What an assistant seat does before its first reply, quoted word for word in its brief, so the person does not wait in silence for tools (2026-12-17: 5 to 9 s). */
export const ASSISTANT_TOOLS_FIRST = "Before your first reply, load in one ToolSearch call the tools you have for Linear issues and their comments, for Slack channels, threads and search, and the Claude in Chrome tools for a tab.";

/**
 * Whether the host file's `tickets.liaison.assistant` is on: the person wants the liaison to act for them on the machine, and in their Chrome, and not only read the board. Anything but `true` is off.
 * @param host the parsed host file, or null when it could not be read
 */
export function isLiaisonAssistant(host: ParsedHost | null): boolean {
  const tickets = host?.tickets as { liaison?: { assistant?: unknown } } | undefined;
  return tickets?.liaison?.assistant === true;
}

/** The shipped roster's entry for the seat, and the path of the brief beside it. Throws when the file is not what the tool ships. */
function shippedSeat(): { entry: RosterEntry; brief: string } {
  const { live } = JSON.parse(readFileSync(LIAISON_ROSTER, "utf8")) as { live: RosterEntry[] };
  const entry = live.find(({ name }) => name === LIAISON_SEAT);
  if (entry?.brief === undefined) throw new Error(`the shipped roster ${LIAISON_ROSTER} names no brief for ${LIAISON_SEAT}`);
  return { entry, brief: join(dirname(LIAISON_ROSTER), entry.brief) };
}

/**
 * The environment of the seat's pane: the host file, so `atomaut` finds this host, and the GitHub account the board runs as, which `chairman:reply` asks for. No ticket variable: `atomaut mcp` refuses to start
 * under one.
 * @param hostFile the host file the board runs on
 * @param env the board's own environment, for its GitHub account
 */
export function liaisonPaneEnv(hostFile: string, env: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const account = env.GH_CONFIG_DIR;
  return { ATOMAUT_HOST: hostFile, ...(account === undefined || account === "" ? {} : { GH_CONFIG_DIR: account }) };
}

/**
 * What `--mcp-config` names: the board's own tools, served by the `atomaut` on the `PATH` (the one the units run), for the host at `hostFile`.
 * @param hostFile the host file the board runs on
 */
export function liaisonMcpConfig(hostFile: string): { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> } {
  return { mcpServers: { [MCP_SERVER_NAME]: { command: "atomaut", args: ["mcp"], env: { ATOMAUT_HOST: hostFile } } } };
}
