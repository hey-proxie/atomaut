import { mkdirSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { browserSessions, browserSessionsPath } from "../remote-access/browser-sessions.ts";
import { createConnections } from "../remote-access/connections.ts";
import type { Connection } from "../remote-access/connections.types.ts";
import { createLastKnown, lastKnownDirectory } from "../remote-access/last-known.ts";
import { createRemotes } from "../remote-access/remote.ts";
import type { Runner } from "../remote-access/remote.types.ts";
import { httpForward } from "../remote-access/remote-proxy.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { createUi } from "../ui-server.ts";
import type { PairCode } from "./index.types.ts";
import type { FixtureHandlerFactory, ForwardedCall, ForwarderOptions, InstanceOptions, LocalInstance, SshRunnerOptions, SshRunOptions, UiOptions } from "./ui-server-fixture.types.ts";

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
  const base = temporaryDirectory("ui-build-");
  const root = join(base, "build");
  for (const [name, text] of Object.entries(BUILT_FILES)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  writeFileSync(join(base, "package.json"), "{\"name\": \"not the build's\"}");
  return { base, root };
}

export async function pairedCookie(base: string, key: string): Promise<string> {
  const minted = await fetch(`${base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": key } });
  const { code } = await minted.json() as PairCode;
  const paired = await pairWith(base, code);
  return String(paired.headers.get("set-cookie")).split(";", 1)[0];
}

/**
 * The page's service for `list`, in front of this machine's real instance, with ssh connections answered by `forward` or failing.
 * A lookup the instance cannot answer for is a failed one, which a worker link still redirects past.
 *
 * @param list the connections the page serves
 * @param options the page's settings, all optional (see `UiOptions`)
 * @param options.refusal the refusal the host file gives, or none
 * @param options.sshFails whether every ssh call fails
 * @param options.mintTerminal the terminal the instance mints, when a test gives one
 * @param options.queue the queue the instance starts with
 * @param options.terminal the terminal address the instance is given
 * @param options.lookupFails whether the instance cannot answer the terminal-run lookup
 * @param options.uiBuilds the built UI folders the page serves
 * @param options.noBuild why no build is served, "updating" or "missing"
 * @param options.remembering the state folder of the last-known reads, and whether the instance is down
 * @param options.healBuild what runs to heal the build, when a test gives one
 */
export async function ui(list: readonly Connection[], { refusal, sshFails = false, mintTerminal, queue, terminal, lookupFails = false, uiBuilds, noBuild, remembering, healBuild }: UiOptions = {}) {
  const local = await instance({ mintTerminal, queue, terminal });
  const ssh = sshRunner({ fails: sshFails });
  const forwarded: ForwardedCall[] = [];
  const connections = connectionsOf(list, local, ssh.runner);
  const forward = forwarderFor({ lookupFails, remembering, forwarded });
  const sessions = browserSessions(browserSessionsPath(local.stateDir), () => 7);
  const served = await listen((port) => createUi({ port, key: local.key, sessions, read: { connections: list, refusal: refusal ?? null, migrated: null }, connections, forward, uiBuilds, noBuild, ...(healBuild !== undefined && { healBuild }), ...(remembering !== undefined && { lastKnown: createLastKnown(lastKnownDirectory(remembering.stateDir)) }) }).handle);
  const close = async () => { await served.close(); await local.close(); };
  return { ...served, local, ssh, forwarded, close, [Symbol.asyncDispose]: close };
}

export type Served = Awaited<ReturnType<typeof ui>>;

const isSshConnection = (connection: Connection): boolean => connection.kind === "ssh";

const ignore = (): void => {};

const scheduleIgnored = () => ignore;

function connectionsOf(list: readonly Connection[], local: LocalInstance, runner: Runner) {
  const remotes = createRemotes(list.filter(isSshConnection) as never, { runner, log: ignore, schedule: scheduleIgnored });
  return createConnections(list, { local: { port: local.port, keyPath: boardKeyPath(local.stateDir) }, remotes });
}

function forwarderFor({ lookupFails, remembering, forwarded }: ForwarderOptions): Forward {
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
 * @param options the instance's terminal mint, queue and terminal address
 * @param options.mintTerminal the terminal the instance mints, when a test gives one
 * @param options.queue the queue the instance starts with, written to its state folder first
 * @param options.terminal the terminal address template the instance is given
 */
async function instance({ mintTerminal, queue, terminal = "http://127.0.0.1:7318/?ws={workspace}" }: InstanceOptions = {}) {
  const stateDirectory = temporaryDirectory("ticket-ui-state-");
  if (queue !== undefined) writeFileSync(join(stateDirectory, "queue.json"), JSON.stringify(queue));
  const key = boardKey(boardKeyPath(stateDirectory));
  const seen: IncomingMessage["headers"][] = [];
  const served = await listen((port) => {
    const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: stateDirectory, tickets: { port, terminal } });
    const board = createBoard({ settings, source: oneTicketSource(), codeHost: createFakeCodeHost(), key, queuePath: join(stateDirectory, "queue.json"), choicePath: join(stateDirectory, "choice.json"), pool: quietPool(), now: () => 7, mintTerminal });
    return (request, response) => { seen.push(request.headers); return board.handle(request, response); };
  });
  return { ...served, stateDir: stateDirectory, key, seen };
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
function sshRunner({ fails = false }: SshRunnerOptions = {}) {
  const ran: (readonly string[])[] = [];
  const runner: Runner = {
    run: sshRun({ fails, ran }),
    start: (argv) => { ran.push(argv); return { exited: new Promise(() => {}), stop: () => {} }; },
    freePort: async () => 50_001,
    privateSocket: () => ({ path: "/private/board.sock", remove: () => {} }),
    listening: async () => true,
  };
  return { ran, runner };
}

function sshRun({ fails, ran }: SshRunOptions): Runner["run"] {
  return async (argv) => {
    ran.push(argv);
    return fails ? { code: 255, stdout: "", stderr: "agents: Permission denied (publickey)." } : { code: 0, stdout: JSON.stringify({ port: 4747, key: REMOTE_KEY, terminal: null }), stderr: "" };
  };
}

/** A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
export async function listen(handle: FixtureHandlerFactory) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const handler = handle(port);
  const server = createServer((request, response) => { void handler(request, response); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((done) => server.close(() => done())) };
}
