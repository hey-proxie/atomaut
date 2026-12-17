// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr is a fake held in memory, or a script on a temporary PATH; the voice provider is only named in a host file and nothing reads a secret
/**
 * HEY-104, STEP 2: THE BOARD KEEPS THE LIAISON SEAT OF A TICKET-ONLY HOST.
 *
 * Each case drives the seat's sweep over `fake-herdr.ts`, which records every call, with a host file on disk that a test changes between sweeps: the seat is read from the host file each time, never cached.
 * `host` is the host file's `tickets.messaging`; `session` is `tickets.herdrSession`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { RECIPIENT } from "../../messaging/converse.ts";
import { SPOKEN_PERSONA } from "../../messaging/spoken.ts";
import { startRefusal } from "../../mcp/server.ts";
import { MCP_SERVER_NAME, MCP_TOOL_NAMES } from "../../mcp/tool-names.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { type PoolContext, newPoolContext } from "../pool-context.ts";
import { poolFixture } from "../pool-fixture.ts";
import { ASSISTANT_TOOLS_FIRST, ASSISTANT_WRITES_ASK_FIRST, isLiaisonAssistant, keepLiaisonSeat, LIAISON_ASSISTANT_BRIEF, liaisonMcpConfig, liaisonTierOf, liaisonPaneEnv, liaisonSeatSettled, LIAISON_CONTEXT, LIAISON_EVERY_MS, LIAISON_FOLDER, LIAISON_IDLE_BEFORE_COMPACT_MS, LIAISON_ROSTER, LIAISON_SEAT } from "./seat.ts";

const SESSION = "board-x";
const VOICE = { provider: "voice", liveDelivery: ["liaison"] };
const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);
/** The seat's last turn every test reads by default: none, so no test reads this machine's own transcripts. A compaction test sets its own. */
let lastTurn: { cacheRead: number; model: string } | null = null;
LIAISON_CONTEXT.lastTurn = () => lastTurn;
const BRIEF = fileURLToPath(new URL("./brief.md", import.meta.url));
const INTERRUPT = fileURLToPath(new URL("../../interrupt-session.ts", import.meta.url));

const tracker = createFakeTracker();
const source = { assigned: tracker.assigned, read: tracker.read, download: tracker.download, keywords: tracker.keywords };

/** What a board's herdr is held by, when a test holds a sweep out. */
type SeatOptions = Readonly<{ holding?: Promise<void> }>;

/** What a test's host file holds: a ticket-only host's `tickets` block (the session, and `messaging` when it is given), or a host that declares a project. */
type HostShape = Readonly<{ messaging?: unknown; project?: boolean }>;

/**
 * The text of the host file for a host of the given shape.
 * @param shape what `tickets.messaging` holds, when anything, and whether the host declares a project
 */
const hostText = (shape: HostShape): string => JSON.stringify({ clones: {}, ...(shape.project === true ? { primary: "app" } : {}), tickets: { port: 4899, herdrSession: SESSION, ...(shape.messaging === undefined ? {} : { messaging: shape.messaging }) } });

/**
 * Sweep a board whose liaison reads `status` and say what it wrote.
 * @param status the status herdr lists the liaison with
 */
async function writesWhenListed(status: string): Promise<string[]> {
  const board = boardSeat();
  board.status.set(LIAISON_SEAT, status);
  await board.sweep();
  return writesOf(board.calls());
}

/**
 * Sweep a board whose host file has the given shape and say what it wrote.
 * @param shape the host file's shape
 */
async function writesWhenHostIs(shape: HostShape): Promise<string[]> {
  const board = boardSeat(shape);
  await board.sweep();
  return writesOf(board.calls());
}

/**
 * Switch messaging off while the seat reads `status`, and check that the seat is closed, said once, and not started again.
 * @param status the status the seat reads when messaging is switched off
 */
async function assertClosedWhenOff(status: string): Promise<void> {
  const { board, said } = await switchedOffWhile(status);
  assert.deepEqual(writesOf(board.calls()).slice(-1), ["workspace close"], status);
  assert.deepEqual(said, [`liaison: closed workspace w1 (session ${SESSION}, it was ${status}): messaging is off`]);
  board.status.delete(LIAISON_SEAT);
  board.advance(LIAISON_EVERY_MS);
  const before = board.calls().length;
  await board.sweep();
  assert.equal(board.calls().length, before, "off stays off");
}

/**
 * Start the seat, let it read `status`, switch messaging off, and sweep a minute later: what the log said, and the board.
 * @param status the status the seat reads when messaging is switched off
 */
async function switchedOffWhile(status: string) {
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, status);
  board.setHost({ messaging: { provider: "voice", enabled: false } });
  board.advance(LIAISON_EVERY_MS);
  return { board, said: await logged(board.sweep) };
}

/**
 * A board's pool context over a recording herdr whose workspaces are `status`, labelled as a test sets them, and a host file the test rewrites with `setHost`. `agentless` are the labels `agent list` leaves out, as herdr does
 * for a workspace whose agent is gone. `advance` moves the clock; `sweep` runs the seat's keeper at the clock now and waits for it.
 * @param shape the host file's shape
 * @param options a promise every herdr call waits for, so a test can hold a sweep out
 */
function boardSeat(shape: HostShape = { messaging: VOICE }, options: SeatOptions = {}) {
  const { holding } = options;
  let clock = T0;
  const made = poolFixture({ keys: [], tickets: { herdrSession: SESSION }, now: () => clock });
  const hostFile = join(made.root, "host.json");
  writeFileSync(hostFile, hostText(shape));
  const agentless = new Set<string>();
  const trusted: string[] = [];
  const failing: { listings: number[] } = { listings: [] };
  let listings = 0;
  const countListing = (): void => {
    listings += 1;
    if (failing.listings.includes(listings)) throw new Error("herdr did not answer");
  };
  const visibleAgents = (args: string[]): string => {
    const answer = JSON.parse(made.herdr.run(args)) as { result: { agents: { workspace_id: string }[] } };
    const hidden = new Set([...agentless].map((label) => workspaceOf(label)));
    return JSON.stringify({ result: { agents: answer.result.agents.filter((agent) => !hidden.has(agent.workspace_id)) } });
  };
  const herdr = (args: string[]): string => {
    if (args.includes("workspace") && args.includes("list")) countListing();
    return args.includes("agent") && args.includes("list") ? visibleAgents(args) : made.herdr.run(args);
  };
  const workspaceOf = (label: string): string => {
    const listed = (JSON.parse(made.herdr.run(["--session", SESSION, "workspace", "list"])) as { result: { workspaces: { label: string; workspace_id: string }[] } }).result.workspaces;
    return listed.find((workspace) => workspace.label === label)?.workspace_id ?? "";
  };
  const ctx: PoolContext = newPoolContext(made.store, { settings: made.settings, source, hook: { node: "/node", bin: "/tool/versions/v0.273.0/src/bin.ts" }, codeHost: createFakeCodeHost(), herdr, hostFile, now: () => clock,
    ...(holding === undefined ? {} : { herdrAsync: async (args: string[]) => { await holding; return herdr(args); } }),
    wait: async () => {}, trustDirs: (dirs) => { trusted.push(...dirs); } });
  const calls = (): string[][] => made.herdr.calls.filter((args) => !args.includes("list") && !(args.includes("read") && args.includes("pane")));
  return {
    ...made, ctx, hostFile, agentless, trusted, failing, calls, closing: made.herdr.closing, folder: join(made.settings.stateDir, LIAISON_FOLDER),
    setHost: (next: HostShape) => writeFileSync(hostFile, hostText(next)),
    advance: (ms: number) => { clock += ms; },
    sweep: async () => { keepLiaisonSeat(ctx); await liaisonSeatSettled(ctx); },
  };
}

/**
 * The lines the board's log got while `body` ran (the log is the process's standard error), those of the liaison.
 * @param body what runs while the log is read
 */
async function logged(body: () => Promise<void>): Promise<string[]> {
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
async function finishing(body: () => Promise<void>, cleanup: () => void): Promise<void> {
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
const writesOf = (calls: readonly string[][]): string[] => calls.map((args) => args.slice(2, 4).join(" "));

/**
 * The call that created the seat's workspace, and the one that started its agent.
 * @param calls the argv of each call
 */
const createOf = (calls: readonly string[][]): string[] => calls.find((args) => args[2] === "workspace" && args[3] === "create") ?? [];
const startOf = (calls: readonly string[][]): string[] => calls.find((args) => args[2] === "agent" && args[3] === "start") ?? [];

/**
 * The `--env` pairs of a `workspace create` call.
 * @param create its argv
 */
const envOf = (create: readonly string[]): Record<string, string> => Object.fromEntries(create.flatMap((arg, at) => (create[at - 1] === "--env" ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : [])));

test("scenario 1: a ticket-only host with messaging on gets a liaison, started in the host's herdr session beside the runs that are there", async () => {
  const board = boardSeat();
  board.status.set("NBF-1", "working");
  const said = await logged(board.sweep);
  const [create, start] = [createOf(board.calls()), startOf(board.calls())];
  assert.deepEqual(create.slice(0, 6), ["--session", SESSION, "workspace", "create", "--label", LIAISON_SEAT]);
  assert.equal(create[create.indexOf("--cwd") + 1], board.folder, "it works in its own folder");
  assert.deepEqual(start.slice(0, 10), ["--session", SESSION, "agent", "start", LIAISON_SEAT, "--kind", "claude", "--pane", "w1:p1", "--"]);
  assert.ok(start.some((arg) => arg.includes(BRIEF)), "its first prompt names the shipped brief by its path");
  assert.ok(board.calls().every((args) => args[1] === SESSION), "every call names the host's session, never org");
  assert.deepEqual(said, [`liaison: started in workspace w1 (session ${SESSION})`]);
  assert.deepEqual(board.trusted, [board.folder], "its folder is trusted before Claude starts there");
});

test("scenario 1: a seat that died is closed and started again at the next sweep, a minute later, and each is one log line", async () => {
  const board = boardSeat();
  await logged(board.sweep);
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  const before = board.calls().length;
  board.advance(LIAISON_EVERY_MS);
  const said = await logged(board.sweep);
  const after = board.calls().slice(before);
  assert.deepEqual(writesOf(after), ["workspace close", "workspace create", "agent start"]);
  assert.deepEqual(after[0].slice(0, 5), ["--session", SESSION, "workspace", "close", "w1"]);
  assert.deepEqual(said, ["liaison: closed workspace w1 (session board-x, it was unknown): it has no agent", `liaison: started again in workspace w2 (session ${SESSION})`]);
});

test("scenario 1: a sweep that finds the liaison listed makes no write, whatever its status", async () => {
  for (const status of ["idle", "working", "blocked", "done"]) assert.deepEqual(await writesWhenListed(status), [], status);
});

test("scenario 1: a workspace that reads unknown with an agent in it is a seat that is running, and one whose pane is gone is not", async () => {
  const running = boardSeat();
  running.status.set(LIAISON_SEAT, "unknown");
  await running.sweep();
  assert.deepEqual(running.calls(), [], "herdr lists an agent in the workspace");
  const gone = boardSeat();
  gone.status.set(LIAISON_SEAT, "unknown");
  const first = gone.herdr.run;
  gone.herdr.run = (args: string[]) => {
    if (args.includes("pane") && args.includes("read")) throw Object.assign(new Error("herdr exited 1"), { stderr: "pane_not_found" });
    return first(args);
  };
  await gone.sweep();
  assert.deepEqual(writesOf(gone.calls()).slice(0, 1), ["workspace close"]);
});

test("scenario 1: a listing herdr could not give starts nothing, at the first reading and at the second", async () => {
  const first = boardSeat();
  first.failing.listings = [1];
  const said = await logged(first.sweep);
  assert.deepEqual(first.calls(), []);
  assert.deepEqual(said, ["liaison: not checked: herdr could not be asked, so the seat was neither started nor closed"]);
  const second = boardSeat();
  second.failing.listings = [2];
  const again = await logged(second.sweep);
  assert.deepEqual(second.calls(), []);
  assert.deepEqual(again, ["liaison: not started: herdr's listing could not be confirmed at the moment of the start, so it was left for the next sweep"]);
});

test("scenario 1: a start herdr refuses closes the workspace it opened, and the next sweep tries again", async () => {
  const board = boardSeat();
  const refusing = board.herdr.run;
  let refuse = true;
  board.herdr.run = (args: string[]) => {
    if (refuse && args.includes("agent") && args.includes("start")) board.herdr.calls.push(args);
    if (refuse && args.includes("agent") && args.includes("start")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: "no such kind" } }) });
    return refusing(args);
  };
  const said = await logged(board.sweep);
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start", "workspace close"]);
  assert.match(said[0], /^liaison: not started: herdr refused to start it \(no such kind\) -- the workspace it opened \(w1\) was closed$/);
  refuse = false;
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(writesOf(board.calls()).slice(-2), ["workspace create", "agent start"]);
});

test("scenario 1: a dead seat's workspace herdr will not close is not followed by a second workspace under the label", async () => {
  const board = boardSeat();
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  board.closing.refusal = "pane is busy";
  const said = await logged(board.sweep);
  assert.deepEqual(writesOf(board.calls()), ["workspace close"]);
  assert.equal(said.length, 1);
  assert.match(said[0], /^liaison: could not close workspace \S+: /);
});

test("scenario 1: sweeps are a minute apart", async () => {
  const board = boardSeat();
  await board.sweep();
  const asked = board.herdr.calls.length;
  board.advance(LIAISON_EVERY_MS - 1);
  await board.sweep();
  assert.equal(board.herdr.calls.length, asked, "a second inside the minute asks herdr nothing");
});

test("scenario 1: a pass that finds a sweep still out begins none, so the seat is not started twice", async () => {
  let release: () => void = () => {};
  const board = boardSeat(undefined, { holding: new Promise<void>((resolve) => { release = resolve; }) });
  keepLiaisonSeat(board.ctx);
  board.advance(LIAISON_EVERY_MS);
  keepLiaisonSeat(board.ctx);
  release();
  await liaisonSeatSettled(board.ctx);
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start"]);
});

test("scenario 1: the pool's pass starts the seat, beside the pass and not awaited by it", async () => {
  const board = boardSeat();
  const pool = board.restart({ hostFile: board.hostFile, trustDirs: () => {} });
  await pool.tick();
  for (let spin = 0; spin < 200 && startOf(board.calls()).length === 0; spin++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(startOf(board.calls()).slice(0, 5), ["--session", SESSION, "agent", "start", LIAISON_SEAT]);
});

test("scenario 3: the stop intent, `interrupt:session liaison`, reaches the seat the board started and sends it Escape", async () => {
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, "working");
  const listing = board.herdr.run(["--session", SESSION, "workspace", "list"]);
  const dir = tmpDir("liaison-stop-");
  const log = join(dir, "calls");
  writeFileSync(join(dir, "herdr"), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in *"workspace list"*) echo '${listing}';; esac\n`);
  chmodSync(join(dir, "herdr"), 0o755);
  const env = { PATH: `${dir}:${process.env.PATH ?? ""}`, HOME: dir, AGENT_ORG_HOST: board.hostFile };
  const ran = spawnSync(process.execPath, [INTERRUPT, LIAISON_SEAT], { env, encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "interrupt:session liaison: interrupted");
  assert.deepEqual(readFileSync(log, "utf8").split("\n").filter(Boolean), [`--session ${SESSION} workspace list`, `--session ${SESSION} agent send-keys liaison esc`]);
});

test("scenario 4: with messaging absent, or switched off, no seat is started and nothing is written", async () => {
  for (const shape of [{}, { messaging: { provider: "voice", enabled: false } }]) assert.deepEqual(await writesWhenHostIs(shape), [], JSON.stringify(shape));
});

test("scenario 4: messaging switched off closes the seat the board started, working or not, and nothing starts it again", async () => {
  for (const status of ["idle", "working"]) await assertClosedWhenOff(status);
});

test("scenario 4: turning messaging on again without restarting the board starts the seat", async () => {
  const board = boardSeat({});
  await board.sweep();
  assert.deepEqual(board.calls(), []);
  board.setHost({ messaging: VOICE });
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(writesOf(board.calls()), ["workspace create", "agent start"]);
});

test("scenario 4: a messaging key its reader refuses is off, said once", async () => {
  const board = boardSeat({ messaging: { provider: 7 } });
  const said = await logged(async () => { await board.sweep(); board.advance(LIAISON_EVERY_MS); await board.sweep(); });
  assert.deepEqual(board.calls(), []);
  assert.equal(said.length, 1);
  assert.match(said[0], /^liaison: messaging is off, because its setting is refused: .*tickets\.messaging/);
});

test("scenario 4: on a host with a project the sweep makes no herdr call at all, and a host file that cannot be read is left alone", async () => {
  const project = boardSeat({ messaging: VOICE, project: true });
  await project.sweep();
  assert.deepEqual(project.herdr.calls, []);
  const unreadable = boardSeat();
  writeFileSync(unreadable.hostFile, "{ not json");
  unreadable.status.set(LIAISON_SEAT, "idle");
  await unreadable.sweep();
  assert.deepEqual(unreadable.herdr.calls, []);
});

test("scenario 5: the seat is started with the board's tools: an `agent-org` server for this host, passed with --mcp-config, and --disallowedTools last", async () => {
  const board = boardSeat();
  await board.sweep();
  const mcp = join(board.folder, "mcp.json");
  assert.deepEqual(JSON.parse(readFileSync(mcp, "utf8")), { mcpServers: { "agent-org": { command: "agent-org", args: ["mcp"], env: { AGENT_ORG_HOST: board.hostFile } } } });
  assert.equal(MCP_SERVER_NAME, "agent-org");
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail[tail.indexOf("--mcp-config") + 1], mcp);
  assert.ok(tail.indexOf("--mcp-config") > 0 && tail.indexOf("--mcp-config") < tail.indexOf("--model"), "the prompt, then --mcp-config, then the seat's flags");
  assert.deepEqual(tail.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.deepEqual(tail.slice(tail.indexOf("--model"), tail.indexOf("--model") + 4), ["--model", "sonnet", "--effort", "medium"], "the seat's defaults: the shipped roster sets no model");
});

test("scenario 5: the mcp.json is written again at each start, naming the host file in force", async () => {
  const board = boardSeat();
  await board.sweep();
  mkdirSync(board.folder, { recursive: true });
  writeFileSync(join(board.folder, "mcp.json"), "stale");
  board.status.set(LIAISON_SEAT, "unknown");
  board.agentless.add(LIAISON_SEAT);
  board.advance(LIAISON_EVERY_MS);
  await board.sweep();
  assert.deepEqual(JSON.parse(readFileSync(join(board.folder, "mcp.json"), "utf8")), liaisonMcpConfig(board.hostFile));
});

test("scenario 5: the pane carries the host file and no ticket variable, so `agent-org mcp` starts there; it works outside every ticket worktree", async () => {
  const board = boardSeat();
  await board.sweep();
  const create = createOf(board.calls());
  const env = envOf(create);
  assert.equal(env.AGENT_ORG_HOST, board.hostFile);
  assert.equal(env.AGENT_ORG_TICKET, undefined);
  assert.equal(env.AGENT_ORG_TICKET_HOST, undefined);
  assert.equal(startRefusal(env), null);
  const cwd = create[create.indexOf("--cwd") + 1];
  assert.ok(!cwd.startsWith(`${board.settings.worktreeRoot}/`) && !cwd.startsWith(join(board.settings.stateDir, "tickets")), `${cwd} is not under a ticket's worktree`);
  assert.deepEqual(liaisonPaneEnv("/h/host.json", { GH_CONFIG_DIR: "/gh" }), { AGENT_ORG_HOST: "/h/host.json", GH_CONFIG_DIR: "/gh" }, "the board's GitHub account goes with it, which `chairman:reply` asks for");
  assert.deepEqual(liaisonPaneEnv("/h/host.json", {}), { AGENT_ORG_HOST: "/h/host.json" });
});

/** The backticked names that begin each bullet of the brief's read list, and those in its list of the tools that change something. */
function briefTools(): { reads: string[]; changes: string[] } {
  const text = readFileSync(BRIEF, "utf8");
  const reads = [...text.matchAll(/^- `([a-z_]+)`:/gm)].map((match) => match[1]);
  const sentence = /The tools that change something are (.*?)\. When you are not sure/s.exec(text)?.[1] ?? "";
  return { reads, changes: [...sentence.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]) };
}

test("scenario 5: the brief names every tool of the board's server exactly once, by its name in tool-names.ts, as one that reads or one that changes", () => {
  const { reads, changes } = briefTools();
  assert.deepEqual([...reads, ...changes].sort(), [...MCP_TOOL_NAMES].sort());
  for (const name of ["board_status", "needs_attention", "board_log", "ticket", "pr"]) assert.ok(reads.includes(name), `${name} is a read the liaison answers from`);
});

test("scenario 5: the brief quotes the spoken persona word for word, and says what to do before an action and when stopped", () => {
  const text = readFileSync(BRIEF, "utf8");
  assert.ok(text.includes(SPOKEN_PERSONA.join("\n")), "the persona is the constant's, not a copy that drifts");
  assert.match(text, /Before you call any tool that changes something, say back in a reply what you will do/);
  assert.match(text, /Act only on the person's yes in a later message/);
  assert.match(text, /agent-org chairman:reply --to <ref>/);
  assert.match(text, /Put what you read from the board after a line that starts `My read:`/);
  assert.match(text, /do not resume it unless the next message asks you to/);
});

test("the seat is the recipient the converse queue addresses, and the shipped roster names it a persistent seat with a brief that exists", () => {
  assert.equal(LIAISON_SEAT, RECIPIENT);
  const roster = JSON.parse(readFileSync(LIAISON_ROSTER, "utf8")) as { live: { name: string; persistent?: boolean; brief?: string }[] };
  assert.deepEqual(roster.live.map(({ name, persistent }) => [name, persistent]), [[LIAISON_SEAT, true]]);
  assert.equal(existsSync(join(LIAISON_ROSTER, "..", roster.live[0].brief ?? "")), true);
});

test("tickets.liaison names the seat's model and effort, and a value that is not a plain word is ignored", async () => {
  const board = boardSeat();
  const host = JSON.parse(readFileSync(board.hostFile, "utf8"));
  writeFileSync(board.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { model: "haiku", effort: "low" } } }));
  await board.sweep();
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.deepEqual(tail.slice(tail.indexOf("--model"), tail.indexOf("--model") + 4), ["--model", "haiku", "--effort", "low"]);
  assert.deepEqual(liaisonTierOf({ tickets: { liaison: { model: "haiku --dangerously-load", effort: 3 } } }), {});
  assert.deepEqual(liaisonTierOf(null), {});
});

test("tickets.liaison.assistant starts the seat with --chrome before its own flags, and tells it to read the assistant brief and load its common tools before its first reply", async () => {
  const board = boardSeat();
  const host = JSON.parse(readFileSync(board.hostFile, "utf8"));
  writeFileSync(board.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await board.sweep();
  const start = startOf(board.calls());
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail.indexOf("--chrome") > tail.indexOf("--mcp-config"), true);
  assert.equal(tail.indexOf("--chrome") < tail.indexOf("--model"), true);
  assert.match(tail[0], /Then read `[^`]*assistant\.md`/);
  assert.ok(tail[0].endsWith(` ${ASSISTANT_TOOLS_FIRST}`), "the seat is started told to load its common tools before its first reply");
  assert.match(ASSISTANT_TOOLS_FIRST, /^Before your first reply, load in one ToolSearch call .*Linear issues .*Slack channels, threads and search, and the Claude in Chrome tools/);
  assert.equal(existsSync(LIAISON_ASSISTANT_BRIEF), true);
});

test("without tickets.liaison.assistant, or with it anything but true, the seat has no --chrome and no assistant brief", async () => {
  const board = boardSeat();
  await board.sweep();
  const tail = startOf(board.calls()).slice(1);
  assert.equal(tail.includes("--chrome"), false);
  assert.doesNotMatch(tail.join(" "), /assistant\.md/);
  assert.doesNotMatch(tail.join(" "), /ToolSearch/, "a board-only seat is not told to load the assistant's tools");
  assert.equal(isLiaisonAssistant({ tickets: { liaison: { assistant: "yes" } } }), false);
  assert.equal(isLiaisonAssistant(null), false);
});

test("an assistant seat is started told to read back every write and wait for a yes, and that push, merge and secrets stay barred; a board-only seat is not", async () => {
  const assistant = boardSeat();
  const host = JSON.parse(readFileSync(assistant.hostFile, "utf8"));
  writeFileSync(assistant.hostFile, JSON.stringify({ ...host, tickets: { ...host.tickets, liaison: { assistant: true } } }));
  await assistant.sweep();
  const prompt = startOf(assistant.calls()).slice(startOf(assistant.calls()).indexOf("--") + 1)[0];
  assert.ok(prompt.includes(` ${ASSISTANT_WRITES_ASK_FIRST} `), prompt);
  assert.match(ASSISTANT_WRITES_ASK_FIRST, /^You may make any write, including changing a ticket and messaging someone else, but before each one say back exactly what you will do and where, and do it only when the person's next message says yes to it; anything else, or silence, means no\. Never push, merge or reveal a secret\.$/);
  const boardOnly = boardSeat();
  await boardOnly.sweep();
  assert.equal(startOf(boardOnly.calls()).join(" ").includes(ASSISTANT_WRITES_ASK_FIRST), false);
  assert.doesNotMatch(readFileSync(LIAISON_ASSISTANT_BRIEF, "utf8"), /outside your own folder|never speak or write to anyone but the person/, "the brief does not narrow the rule, nor bar writing to others");
});

/** The writes of a seat started, then in `status` (idle by default) for `idleMs` over sweeps a minute apart, with its last turn `turn`. */
async function writesWhenIdle(turn: { cacheRead: number; model: string } | null, { idleMs = LIAISON_IDLE_BEFORE_COMPACT_MS, status = "idle" } = {}): Promise<{ writes: string[]; prompts: string[][]; said: string[] }> {
  lastTurn = turn;
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, status);
  const before = board.calls().length;
  const said: string[] = [];
  for (let waited = 0; waited <= idleMs; waited += LIAISON_EVERY_MS) {
    board.advance(LIAISON_EVERY_MS);
    said.push(...(await logged(board.sweep)));
  }
  lastTurn = null;
  const after = board.calls().slice(before);
  return { writes: writesOf(after), prompts: after.filter((args) => args[2] === "agent" && args[3] === "prompt"), said };
}

test("a liaison idle for two sweeps and over half its Sonnet window is compacted then, once, and said; the next order does not wait for it", async () => {
  const { writes, prompts, said } = await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" });
  assert.deepEqual(writes, ["agent prompt"]);
  assert.deepEqual(prompts[0].slice(0, 2), ["--session", SESSION]);
  assert.equal(prompts[0].at(-1), "/compact");
  assert.deepEqual(said, [`liaison: compacted while idle, at 600000 tokens (session ${SESSION})`]);
});

test("a liaison is not compacted while working, before two idle sweeps, or under the threshold for its model", async () => {
  assert.deepEqual((await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" }, { status: "working" })).writes, [], "working");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" }, { idleMs: LIAISON_IDLE_BEFORE_COMPACT_MS - 2 * LIAISON_EVERY_MS })).writes, [], "idle for one sweep");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 130_000, model: "claude-sonnet-5-5" })).writes, [], "a Sonnet seat at 130k is under half its window");
  assert.deepEqual((await writesWhenIdle(null)).writes, [], "no transcript to read");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 130_000, model: "claude-opus-5" })).writes, ["agent prompt"], "another model keeps the 120k threshold");
});
