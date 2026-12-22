/**
 * Split out of `src/ticket-mode/ui-server.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ENDED_QUEUE, LABELS, PERSONAL, PLAIN, REMOTE_KEY, TERMINAL_WITH_PANE, WORK, answersFor, builtUi, instance, listen, pageOver, pairWith, pairedCookie, pairedOverBuild, rawRequest, sendAs, sshRunner, tailnetPage, ticket, typeAndCache, ui.
 */
// @ts-check

import {
  createServer, request as httpRequest, type IncomingMessage, type ServerResponse,
} from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { boardKey, boardKeyPath } from "./board-key.ts";
import { browserSessions, browserSessionsPath } from "./browser-sessions.ts";
import { createConnections, type Connection, type ConnectionsRead } from "./connections.ts";
import { createRemotes, type Runner } from "./remote.ts";
import { createLastKnown, lastKnownDir } from "./last-known.ts";
import { httpForward, type Forward } from "./remote-proxy.ts";
import { createBoard } from "./server.ts";
import { parseTicketSettings } from "./settings.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { createUi } from "./ui-server.ts";
import type { TerminalMint } from "./terminal-pair.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

export const REMOTE_KEY = "c".repeat(48);

export const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

export /** The labels this machine's instance gives its ticket, which the page reads through a connection like every other field. */
const LABELS = [{ name: "Fleet", group: "Goal" }, { name: "Bug", group: null }];

export const WORK: Connection = { name: "work", kind: "local" };

export const PERSONAL: Connection = { name: "personal", kind: "ssh", ssh: "agents", agentOrg: "agent-org" };

export const pairWith = (base: string, code: string) => fetch(`${base}/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });

export /** The page on the tailnet: its MagicDNS name is what `name` answers through the exposure, on the tailnet's port 9443, in front of no connections. */
async function tailnetPage(name: () => Promise<string | null>) {
  const named = Object.assign(createFakeExposure("placeholder", { ui: 9443, terminal: 9444 }), { machineName: name, hosts: ({ name: machine, port }: { name: string; port: number }) => [`${machine}:${port}`], origins: ({ name: machine, port }: { name: string; port: number }) => [`https://${machine}:${port}`] });
  return pageOver(named);
}

export /** The page in front of no connections, served by `exposure`. */
async function pageOver(exposure: ReturnType<typeof createFakeExposure>) {
  const stateDir = tmpDir("ticket-ui-exposed-");
  const key = boardKey(boardKeyPath(stateDir));
  const sessions = browserSessions(browserSessionsPath(stateDir), () => 7);
  const read: ConnectionsRead = { connections: [], refusal: null, migrated: null };
  const connections = createConnections([], { local: { port: 4747, keyPath: boardKeyPath(stateDir) } });
  const served = await listen((port) => createUi({ port, key, sessions, read, connections, exposure }).handle);
  return { ...served, key };
}

export /** A server for `handle` on a free port on 127.0.0.1: its base address, and what closes it. */
async function listen(handle: (port: number) => (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  const handler = handle(port);
  const server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((done) => server.close(() => done())) };
}

export /** A request to the page with `host` as its Host header: node:http, since fetch sets its own. */
function sendAs(base: string, host: string, path: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; body: string; setCookie: string }>((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method, headers: { host, ...headers } }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text, setCookie: String(res.headers["set-cookie"] ?? "") }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

export const PLAIN = "http://127.0.0.1:7318/?ws=w1";

export /** The terminal template with the pane too, and the run whose terminal a link names: a finished new-ticket request on `w1:p1`. */
const TERMINAL_WITH_PANE = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";

export const ENDED_QUEUE = { entries: [], max: 1, paused: true, writers: [{ id: "w1", request: "r", mode: "grill", form: {}, phase: "finished", queuedAt: 1, finishedAt: 5,
  failure: "its agent exited: its herdr workspace is gone", drafts: [], rejected: [], workspace: "w1", pane: "w1:p1" }] };

export /** What a served file's headers say of its type and how long it is kept. */
const typeAndCache = (response: Response) => ({ type: response.headers.get("content-type"), cache: response.headers.get("cache-control"), sniff: response.headers.get("x-content-type-options") });

export /** The page's service over a built UI, and the cookie of a browser paired with it. */
async function pairedOverBuild(build = builtUi(), list: readonly Connection[] = [WORK]) {
  const served = await ui(list, { uiBuilds: [build.root] });
  return { ...build, served, cookie: await pairedCookie(served.base, served.local.key) };
}

export /** A built UI in a fresh folder, as Astro writes it under `base: "/"`, beside a file that is not the build's. */
function builtUi() {
  const base = tmpDir("ui-build-");
  const root = join(base, "build");
  const files: Record<string, string> = {
    "index.html": "<!doctype html><title>Next root</title>", "settings/index.html": "<!doctype html><title>Next settings</title>", "runs/index.html": "<!doctype html><title>Next runs</title>",
    "_astro/app.abc123.js": "console.log('app');", "favicon.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
  };
  for (const [name, text] of Object.entries(files)) {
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

export /** The page's service for `list`, in front of this machine's real instance, with ssh connections answered by `forward` or failing. */
async function ui(list: readonly Connection[], { refusal = null, sshFails = false, mintTerminal, queue, terminal, lookupFails = false, uiBuilds, noBuild, remembering, healBuild }: { refusal?: string | null; sshFails?: boolean;
  mintTerminal?: () => Promise<TerminalMint>; queue?: object; terminal?: string; lookupFails?: boolean; uiBuilds?: readonly string[]; noBuild?: "updating" | "missing"; remembering?: { stateDir: string; down: { value: boolean } };
  healBuild?: () => void } = {}) {
  const local = await instance(mintTerminal, { queue, terminal });
  const ssh = sshRunner({ fails: sshFails });
  const forwarded: { path: string; key: string; host: string }[] = [];
  const read: ConnectionsRead = { connections: list, refusal, migrated: null };
  const remotes = createRemotes(list.filter((c) => c.kind === "ssh") as never, { runner: ssh.runner, log: () => {}, schedule: () => () => {} });
  const connections = createConnections(list, { local: { port: local.port, keyPath: boardKeyPath(local.stateDir) }, remotes });
  const forward: Forward = async (target, request) => {
    // A lookup the instance cannot answer for is a failed one, which a worker link still redirects past (A11-129).
    if (lookupFails && request.path === "/api/terminal-run") return { status: 500, body: "{}" };
    if ("origin" in target.address) return httpForward(target, request);
    if (remembering?.down.value) throw new Error("socket hang up");
    forwarded.push({ path: request.path, key: target.key, host: target.host });
    return { status: 200, body: JSON.stringify({ entries: [], max: 1, paused: false }) };
  };
  const sessions = browserSessions(browserSessionsPath(local.stateDir), () => 7);
  const served = await listen((port) => createUi({ port, key: local.key, sessions, read, connections, forward, uiBuilds, noBuild, ...(healBuild === undefined ? {} : { healBuild }), ...(remembering === undefined ? {} : { lastKnown: createLastKnown(lastKnownDir(remembering.stateDir)) }) }).handle);
  return { ...served, local, ssh, forwarded, close: async () => { await served.close(); await local.close(); } };
}

export /** This machine's instance, a real one, on its own port with its own key, and the state directory both services share. */
async function instance(mintTerminal?: () => Promise<TerminalMint>, { queue, terminal = "http://127.0.0.1:7318/?ws={workspace}" }: { queue?: object; terminal?: string } = {}) {
  const stateDir = tmpDir("ticket-ui-state-");
  if (queue !== undefined) writeFileSync(join(stateDir, "queue.json"), JSON.stringify(queue));
  const key = boardKey(boardKeyPath(stateDir));
  const seen: IncomingMessage["headers"][] = [];
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  const source: TicketSource = createFakeTracker([{ ...ticket("NBF-1"), labels: LABELS }]);
  const served = await listen((port) => {
    const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir, tickets: { port, terminal } });
    const board = createBoard({ settings, source, codeHost: createFakeCodeHost(), key, queuePath: join(stateDir, "queue.json"), choicePath: join(stateDir, "choice.json"), pool, now: () => 7, mintTerminal });
    return (req, res) => { seen.push(req.headers); return board.handle(req, res); };
  });
  return { ...served, stateDir, key, seen };
}

export /** An ssh runner that reaches "the remote" with `REMOTE_KEY`, or one whose ssh always fails, recording what it is asked to run. */
function sshRunner({ fails = false }: { fails?: boolean } = {}) {
  const ran: (readonly string[])[] = [];
  const runner: Runner = {
    run: async (argv) => {
      ran.push(argv);
      return fails ? { code: 255, stdout: "", stderr: "agents: Permission denied (publickey)." } : { code: 0, stdout: JSON.stringify({ port: 4747, key: REMOTE_KEY, terminal: null }), stderr: "" };
    },
    start: (argv) => { ran.push(argv); return { exited: new Promise(() => {}), stop: () => {} }; },
    freePort: async () => 50001,
    privateSocket: () => ({ path: "/private/board.sock", remove: () => {} }),
    listening: async () => true,
  };
  return { ran, runner };
}

export /** A GET or HEAD over node:http, which keeps the path as written (fetch normalises `..`) and takes a Host of its own. */
function rawRequest(base: string, path: string, { method = "GET", headers = {} }: { method?: string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; headers: IncomingMessage["headers"]; body: string }>((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method, headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

export /** What a paired browser is answered with for each of `paths`: the response and its text. */
async function answersFor(served: Awaited<ReturnType<typeof ui>>, paths: readonly string[]) {
  const cookie = await pairedCookie(served.base, served.local.key);
  return Promise.all(paths.map(async (path) => {
    const answer = await fetch(`${served.base}${path}`, { headers: { cookie }, redirect: "manual" });
    return { path, answer, text: await answer.text(), cookie };
  }));
}
