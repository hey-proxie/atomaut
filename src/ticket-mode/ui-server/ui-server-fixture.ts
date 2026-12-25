import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { browserSessions, browserSessionsPath } from "../remote-access/browser-sessions.ts";
import { createConnections } from "../remote-access/connections.ts";
import { createRemotes } from "../remote-access/remote.ts";
import { createLastKnown, lastKnownDirectory } from "../remote-access/last-known.ts";
import { httpForward } from "../remote-access/remote-proxy.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { createUi } from "../ui-server.ts";
import type { Connection } from "../remote-access/connections.types.ts";
import type { Runner } from "../remote-access/remote.types.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import type { TerminalMint } from "../remote-access/terminal-pair.types.ts";

export const REMOTE_KEY = "c".repeat(48);

const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** The labels this machine's instance gives its ticket, which the page reads through a connection like every other field. */
export const LABELS = [{ name: "Fleet", group: "Goal" }, { name: "Bug", group: null }];

export const WORK: Connection = { name: "work", kind: "local" };
export const PERSONAL: Connection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };

export const pairWith = (base: string, code: string) => fetch(`${base}/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });

const BUILT_FILES: Record<string, string> = {
  "index.html": "<!doctype html><title>Next root</title>", "settings/index.html": "<!doctype html><title>Next settings</title>", "runs/index.html": "<!doctype html><title>Next runs</title>",
  "_astro/app.abc123.js": "console.log('app');", "favicon.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
};

/** A built UI in a fresh folder, as Astro writes it under `base: "/"`, beside a file that is not the build's. */
export function builtUi() {
  const base = tmpDir("ui-build-");
  const root = join(base, "build");
  for (const [name, text] of Object.entries(BUILT_FILES)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  writeFileSync(join(base, "package.json"), "{\"name\": \"not the build's\"}");
  return { base, root };
}

export async function pairedCookie(base: string, key: string): Promise<string> {
  const { code } = await (await fetch(`${base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": key } })).json() as { code: string };
  return String((await pairWith(base, code)).headers.get("set-cookie")).split(";")[0];
}

/**
 * The page's service for `list`, in front of this machine's real instance, with ssh connections answered by `forward` or failing.
 * A lookup the instance cannot answer for is a failed one, which a worker link still redirects past.
 *
 * @param list the connections the page serves
 * @param given the page's settings, all optional
 * @param given.refusal the refusal the host file gives, or none
 * @param given.sshFails whether every ssh call fails
 * @param given.mintTerminal the terminal the instance mints, when a test gives one
 * @param given.queue the queue the instance starts with
 * @param given.terminal the terminal address the instance is given
 * @param given.lookupFails whether the instance cannot answer the terminal-run lookup
 * @param given.uiBuilds the built UI folders the page serves
 * @param given.noBuild why no build is served, "updating" or "missing"
 * @param given.remembering the state folder of the last-known reads, and whether the instance is down
 * @param given.remembering.stateDir the state folder the last-known reads are kept in
 * @param given.remembering.down whether the instance is down
 * @param given.remembering.down.value true while the instance is down
 * @param given.healBuild what runs to heal the build, when a test gives one
 */
export async function ui(list: readonly Connection[], { refusal = null, sshFails = false, mintTerminal, queue, terminal, lookupFails = false, uiBuilds, noBuild, remembering, healBuild }: { refusal?: string | null; sshFails?: boolean;
  mintTerminal?: () => Promise<TerminalMint>; queue?: object; terminal?: string; lookupFails?: boolean; uiBuilds?: readonly string[]; noBuild?: "updating" | "missing"; remembering?: { stateDir: string; down: { value: boolean } };
  healBuild?: () => void } = {}) {
  const local = await instance(mintTerminal, { queue, terminal });
  const ssh = sshRunner({ fails: sshFails });
  const forwarded: { path: string; key: string; host: string }[] = [];
  const connections = connectionsOf(list, local, ssh.runner);
  const forward = forwarderFor({ lookupFails, remembering, forwarded });
  const sessions = browserSessions(browserSessionsPath(local.stateDir), () => 7);
  const served = await listen((port) => createUi({ port, key: local.key, sessions, read: { connections: list, refusal, migrated: null }, connections, forward, uiBuilds, noBuild, ...(healBuild === undefined ? {} : { healBuild }), ...(remembering === undefined ? {} : { lastKnown: createLastKnown(lastKnownDirectory(remembering.stateDir)) }) }).handle);
  return { ...served, local, ssh, forwarded, close: async () => { await served.close(); await local.close(); } };
}

export type Served = Awaited<ReturnType<typeof ui>>;

function connectionsOf(list: readonly Connection[], local: { port: number; stateDir: string }, runner: Runner) {
  const remotes = createRemotes(list.filter((c) => c.kind === "ssh") as never, { runner, log: () => {}, schedule: () => () => {} });
  return createConnections(list, { local: { port: local.port, keyPath: boardKeyPath(local.stateDir) }, remotes });
}

function forwarderFor({ lookupFails, remembering, forwarded }: { lookupFails: boolean; remembering?: { stateDir: string; down: { value: boolean } }; forwarded: { path: string; key: string; host: string }[] }): Forward {
  return async (target, request) => {
    if (lookupFails && request.path === "/api/terminal-run") return { status: 500, body: "{}" };
    if ("origin" in target.address) return httpForward(target, request);
    if (remembering?.down.value) throw new Error("socket hang up");
    forwarded.push({ path: request.path, key: target.key, host: target.host });
    return { status: 200, body: JSON.stringify({ entries: [], max: 1, paused: false }) };
  };
}

/**
 * This machine's instance, a real one, on its own port with its own key, and the state directory both services share.
 *
 * @param mintTerminal the terminal the instance mints, when a test gives one
 * @param given the instance's queue and terminal address
 * @param given.queue the queue the instance starts with, written to its state folder first
 * @param given.terminal the terminal address template the instance is given
 */
async function instance(mintTerminal?: () => Promise<TerminalMint>, { queue, terminal = "http://127.0.0.1:7318/?ws={workspace}" }: { queue?: object; terminal?: string } = {}) {
  const stateDir = tmpDir("ticket-ui-state-");
  if (queue !== undefined) writeFileSync(join(stateDir, "queue.json"), JSON.stringify(queue));
  const key = boardKey(boardKeyPath(stateDir));
  const seen: IncomingMessage["headers"][] = [];
  const served = await listen((port) => {
    const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir, tickets: { port, terminal } });
    const board = createBoard({ settings, source: oneTicketSource(), codeHost: createFakeCodeHost(), key, queuePath: join(stateDir, "queue.json"), choicePath: join(stateDir, "choice.json"), pool: quietPool(), now: () => 7, mintTerminal });
    return (req, res) => { seen.push(req.headers); return board.handle(req, res); };
  });
  return { ...served, stateDir, key, seen };
}

function quietPool() {
  return { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
}

function oneTicketSource(): TicketSource {
  return createFakeTracker([{ ...ticket("NBF-1"), labels: LABELS }]);
}

/**
 * An ssh runner that reaches "the remote" with `REMOTE_KEY`, or one whose ssh always fails, recording what it is asked to run.
 *
 * @param given whether the ssh runner fails
 * @param given.fails true when every ssh call fails
 */
function sshRunner({ fails = false }: { fails?: boolean } = {}) {
  const ran: (readonly string[])[] = [];
  const runner: Runner = {
    run: sshRun({ fails, ran }),
    start: (argv) => { ran.push(argv); return { exited: new Promise(() => {}), stop: () => {} }; },
    freePort: async () => 50001,
    privateSocket: () => ({ path: "/private/board.sock", remove: () => {} }),
    listening: async () => true,
  };
  return { ran, runner };
}

function sshRun({ fails, ran }: { fails: boolean; ran: (readonly string[])[] }): Runner["run"] {
  return async (argv) => {
    ran.push(argv);
    return fails ? { code: 255, stdout: "", stderr: "agents: Permission denied (publickey)." } : { code: 0, stdout: JSON.stringify({ port: 4747, key: REMOTE_KEY, terminal: null }), stderr: "" };
  };
}

/** A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
export async function listen(handle: (port: number) => (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const handler = handle(port);
  const server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((done) => server.close(() => done())) };
}
