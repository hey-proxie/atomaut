/**
 * This file runs no `tailscale`: the exposure plugin does the serving, and a host on `local` refuses by name.
 */
import { createSign, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { Exposure } from "./plugins/contracts/exposure.ts";
import { hostExposure } from "./plugins/host-exposure.ts";
import { hostFilePath, instanceHostFilePath } from "./install/paths.ts";
import { REFUSED_EXIT } from "./install/refused-exit.ts";
import { PluginActivationRefusal } from "./plugins/code-host-slot.ts";
import { TicketSettingsRefusal } from "./ticket-mode/settings/settings-refusal.ts";

/** The errors known by name that say a setting is wrong: this file's own, and the host declaration reader's, whose module is imported only once a command runs. */
const SETTING_REFUSALS: ReadonlySet<string> = new Set(["EventTunnelRefusal", "HostConfigRefusal"]);

/** Whether `error` says a setting is wrong, so that no retry can succeed: a refusal of a host file's reader, or one the plugin loader calls final. */
const isSettingRefusal = (error: unknown): boolean =>
  error instanceof TicketSettingsRefusal || (error instanceof PluginActivationRefusal && error.final) || (error instanceof Error && SETTING_REFUSALS.has(error.name));

/** GitHub's API. */
const GITHUB_API = "https://api.github.com";
/** GitHub refuses a JWT living past ten minutes; `iat` is set a minute back for the clock skew it also refuses. */
const JWT_LIFETIME_SECONDS = 540;
const JWT_BACKDATE_SECONDS = 60;
const base64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

const SECRET_BYTES = 32;
const SECRET_FILE_MODE = 0o600;
const SECRET_DIR_MODE = 0o700;
const REQUEST_TIMEOUT_MS = 15_000;
const DELIVERIES_PER_PAGE = 30;
const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const DELIVERIES_PER_PAGE_MAX = 100;
const MS_PER_SECOND = 1000;
/** What the App must subscribe to (the row's step 4c): the receiver stores the first eight; `status` and `push` are accepted and ignored (202), so the gate does not read them yet. */
export const SUBSCRIBED_EVENTS = Object.freeze(["Pull request", "Pull request review", "Check run", "Check suite", "Workflow run", "Status", "Issues", "Issue comment", "Merge group", "Push"]);

export type Reply = { status: number, text: () => Promise<string> };
export type Fetch = (url: string, init: { method: string, headers: Record<string, string>, body?: string }) => Promise<Reply>;
export type App = { appId: string, keyPath: string };
/** `id` is a string: GitHub's delivery ids do not all fit a JavaScript number, and a redelivery names one exactly. */
export type Delivery = { id: string, guid: string, event: string, action: string | null, status: string, statusCode: number, deliveredAt: string, redelivery: boolean };

/** A failure that names the call and its status, never a body that could echo a secret. */
export class EventTunnelFailure extends Error {
  constructor(why: string, options?: { cause?: unknown }) {
    super(`event-tunnel: ${why}`, options);
    this.name = "EventTunnelFailure";
  }
}

/** A setting no retry can mend, which `why` says. `up` exits {@link REFUSED_EXIT} on it, and the unit's `RestartPreventExitStatus` stops on that (HEY-296). */
const refusal = (why: string): EventTunnelFailure => Object.assign(new EventTunnelFailure(why), { name: "EventTunnelRefusal" });

/** What `command` exits with after `error`: {@link REFUSED_EXIT} when `up` met a setting no retry can mend, else 1. */
const exitAfter = (command: string | undefined, error: unknown): number =>
  command === "up" && isSettingRefusal(error) ? REFUSED_EXIT : 1;

export type Call = { fetch: Fetch, app: App, privateKey: string, now: number, apiBase?: string };

const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/**
 * One delivery as a line a person can quote: the GUID is `X-GitHub-Delivery`, which is the `deliveryId` the receiver queues.
 * @param delivery the delivery as GitHub listed it
 */
export const deliveryLine = (delivery: Delivery) =>
  `${delivery.deliveredAt} ${delivery.guid} ${delivery.event}${delivery.action === null ? "" : `.${delivery.action}`} ${delivery.statusCode} ${delivery.status}${delivery.redelivery ? " (redelivery)" : ""}`;

/** The one HTTPS port Funnel serves, which the event feed's public address is on. */
const FUNNEL_PORT = 443;

type Mount = { publicUrl: string, port: number };

/**
 * The path the receiver is served at: `events.publicUrl`'s.
 * @param mount the receiver's public address and its loopback port
 * @param mount.publicUrl the public address of the event feed
 */
const pathOf = ({ publicUrl }: Mount): string => new URL(publicUrl).pathname;

/** How long `up` waits for the exposure to be ready, and how often it looks: the unit allows 60 s to start. */
export const READY_WAIT_MS = 45_000;
export const READY_POLL_MS = 3_000;

type Declared = { app: App, publicUrl: string, secretPath: string };

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export const realFetch: Fetch = (url, init) => globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

/** This process's host declaration. The reader is imported on first need: a usage line needs none. */
const homeHost = async (): Promise<unknown> => (await import("./host/host-config.ts")).homeHostConfig();

type Runtime = { out: (line: string) => unknown, fetch: Fetch, now: () => number, exposure: () => Promise<Exposure>, sleep: (ms: number) => Promise<void> };

export async function main(argv: string[], deps: { out?: (line: string) => unknown, fetch?: Fetch, now?: () => number, exposure?: () => Promise<Exposure>, sleep?: (ms: number) => Promise<void>, readHost?: () => unknown } = {}): Promise<number> {
  const { out = (line: string) => process.stdout.write(`${line}\n`), fetch = realFetch, now = () => Math.floor(Date.now() / 1000), exposure = hostExposure, sleep = realSleep, readHost = homeHost } = deps;
  const [command] = argv;
  return knownCommand(command) ? runCommand(command, readHost, { out, fetch, now, exposure, sleep }) : usageRefusal(out);
}

async function runCommand(command: string | undefined, readHost: () => unknown, runtime: Runtime): Promise<number> {
  try {
    const host = await readHost() as Parameters<typeof declaredTunnel>[0];
    return command === "deliveries" ? deliveriesFrom(host, runtime) : await commandOn(command, host, runtime);
  } catch (error) {
    runtime.out(error instanceof Error ? error.message : String(error));
    return exitAfter(command, error);
  }
}

function usageRefusal(out: (line: string) => unknown): number {
  out("usage: node src/event-tunnel.ts <up|down|register|deliveries>");
  return REFUSED_EXIT;
}

/**
 * The deliveries listing, returned unawaited so that a failure of the listing leaves `main` as it always has, uncaught.
 * @param host the host declaration
 * @param runtime the output, the fetch and the clock
 */
function deliveriesFrom(host: Parameters<typeof declaredTunnel>[0], runtime: Pick<Runtime, "out" | "fetch" | "now">): Promise<number> {
  return deliverRecent({ call: callOf(declaredTunnel(host), runtime.fetch, runtime.now), out: runtime.out });
}

async function commandOn(command: string | undefined, host: Parameters<typeof declaredTunnel>[0], runtime: Runtime): Promise<number> {
  if (command === "up" || command === "down") return changeOn(command, host, runtime);
  return registerOn(host, runtime);
}

async function changeOn(command: "up" | "down", host: Parameters<typeof declaredTunnel>[0], { out, sleep, exposure }: Runtime): Promise<number> {
  const mount = funnelFacts(host);
  await changeTunnel(command, mount, { out, sleep, exposure: await exposure(), env: process.env });
  return 0;
}

async function registerOn(host: Parameters<typeof declaredTunnel>[0], { out, fetch, now }: Runtime): Promise<number> {
  const declared = declaredTunnel(host);
  const call = callOf(declared, fetch, now);
  out(`secret file ${declared.secretPath}: ${ensureSecretFile(declared.secretPath)}`);
  out(`webhook url set: ${(await registerWebhook(call, { publicUrl: declared.publicUrl, secret: readFileSync(declared.secretPath, "utf8").trim() })).url}`);
  out(`still the chairman's clicks (the API has no field for them): Webhook Active, and subscribe to ${SUBSCRIBED_EVENTS.join(", ")}`);
  return 0;
}

function callOf({ app }: Declared, fetch: Fetch, now: () => number): Call {
  return { fetch, app, privateKey: readFileSync(app.keyPath, "utf8"), now: now() };
}

async function deliverRecent({ call, out }: { call: Call; out: (line: string) => unknown }): Promise<number> {
  for (const delivery of await recentDeliveries(call)) out(deliveryLine(delivery));
  return 0;
}

/** Whether `command` is one of the four the tunnel answers: anything else is the usage line's. */
function knownCommand(command: string | undefined): boolean {
  return command === "register" || command === "deliveries" || command === "up" || command === "down";
}

/**
 * The scheduler App, the public URL and the secret path, from the host's declaration -- or a refusal naming the field that is missing.
 * @param host the host declaration
 * @param host.github the GitHub settings
 * @param host.github.identity the identities, the scheduler's among them
 * @param host.events the event feed's settings
 * @param host.events.tunnel the exposure the feed uses
 * @param host.events.publicUrl the feed's public address
 * @param host.events.receiver the local receiver
 * @param host.events.receiver.secretPath the file holding the webhook secret
 * @param host.events.receiver.port the receiver's loopback port
 */
export function declaredTunnel(host: { github?: { identity?: Record<string, unknown> }, events?: { tunnel?: string, publicUrl?: string, receiver?: { secretPath: string, port: number } } }): Declared {
  const scheduler = host.github?.identity?.scheduler as { mode?: string, appId?: string, keyPath?: string } | undefined;
  if (scheduler?.mode !== "github-apps" || !scheduler.appId || !scheduler.keyPath) {
    throw new EventTunnelFailure("`github.identity.scheduler` is not a `github-apps` identity with an appId and keyPath: there is no App to register");
  }
  const { events } = host;
  if (events?.tunnel !== "tailscale-funnel" || events.publicUrl === undefined || events.receiver === undefined) {
    throw new EventTunnelFailure("`events.tunnel` is not `tailscale-funnel` with a `publicUrl` and a `receiver`: nothing is exposed to register");
  }
  return { app: { appId: scheduler.appId, keyPath: scheduler.keyPath }, publicUrl: events.publicUrl, secretPath: events.receiver.secretPath };
}

/**
 * The two facts the funnel needs, or a refusal naming what is missing. Shares `declaredTunnel`'s reading of `events`.
 * @param host the host declaration
 */
export function funnelFacts(host: Parameters<typeof declaredTunnel>[0]): { publicUrl: string, port: number } {
  const { events } = host;
  if (events?.tunnel !== "tailscale-funnel" || events.publicUrl === undefined || events.receiver === undefined) {
    throw refusal("`events.tunnel` is not `tailscale-funnel` with a `publicUrl` and a `receiver`: nothing is exposed to serve");
  }
  return { publicUrl: events.publicUrl, port: events.receiver.port };
}

/**
 * `up` or `down` as the unit runs it: `up` first refuses an exposure that serves nothing to the internet, naming the host files read, and waits for the exposure to be ready; then {@link changeFunnel}.
 * @param command `up` to serve the path, `down` to take it off the internet
 * @param mount the receiver's public address and its loopback port
 * @param deps the output, the sleep, the exposure and the environment
 * @param deps.out where each line of output goes
 * @param deps.sleep waits between polls
 * @param deps.exposure the exposure the path is served through
 * @param deps.env the process environment
 * @param deps.home the home directory, where the host files are
 */
export async function changeTunnel(command: "up" | "down", mount: Mount, deps: { out: (line: string) => unknown, sleep: (ms: number) => Promise<void>, exposure: Pick<Exposure, "portState" | "serve" | "unserve" | "ports" | "readiness">, env: NodeJS.ProcessEnv, home?: string }): Promise<void> {
  const { out, sleep, exposure, env, home = homedir() } = deps;
  if (command === "up") {
    if (exposure.ports() === null) throw loopbackOnly(env, home);
    await waitUntilReady(exposure, { out, sleep });
  }
  changeFunnel(command, mount, { out, exposure });
}

/**
 * Moves the path to the state `command` names, or says it is already there. Throws when the state afterwards is not the one asked for, so a refused change is never reported as done.
 * It reads the path first and changes nothing when it already has the state asked for: tailscaled refuses a non-root change while the serve config holds a file-path handler, and the node's trace pages are one.
 * It touches one path on port 443 and never resets the exposure or runs an unscoped `off`, since the node's other serve mounts are not this file's.
 * @param command `up` to serve the path, `down` to take it off the internet
 * @param mount the receiver's public address and its loopback port
 * @param deps the output and the exposure
 * @param deps.out where each line of output goes
 * @param deps.exposure the exposure the path is served through
 */
export function changeFunnel(command: "up" | "down", mount: Mount, deps: { out: (line: string) => unknown, exposure: Pick<Exposure, "portState" | "serve" | "unserve" | "ports"> }): void {
  const { out, exposure } = deps;
  const wanted = command === "up";
  const path = pathOf(mount);
  if (pathIsServed(exposure, mount) === wanted) return void out(`${path} is already ${wanted ? "served" : "off"}${exposure.ports() === null && !wanted ? " as far as this exposure can tell (it serves on loopback only: a path an earlier exposure opened is that exposure's to remove)" : ""}: nothing to change`);
  out(`${wanted ? "serve" : "unserve"} ${path} on port ${FUNNEL_PORT}, open to the internet`);
  const result = wanted ? exposure.serve(FUNNEL_PORT, mount.port, { path, funnel: true }) : exposure.unserve(FUNNEL_PORT, { path, funnel: true, local: mount.port });
  if (result.status !== 0) throw failureOf({ exposure, command, path, why: result.refusal ?? (result.stderr || `exit ${result.status}`) });
  if (pathIsServed(exposure, mount) !== wanted) {
    throw new EventTunnelFailure(`the exposure returned and ${path} is still ${wanted ? "NOT served" : "served"}: what it holds at the path says so`);
  }
}

/**
 * What a refusal to serve the path means: an exposure that serves nothing cannot reach the internet, and any other has its own reason.
 * @param failure the refused change
 * @param failure.exposure the exposure that refused
 * @param failure.command `up` or `down`, the change that was refused
 * @param failure.path the path the change was for
 * @param failure.why the exposure's own reason
 */
function failureOf({ exposure, command, path, why }: { exposure: Pick<Exposure, "ports">, command: "up" | "down", path: string, why: string }): EventTunnelFailure {
  if (exposure.ports() === null) return new EventTunnelFailure(`the events tunnel needs an exposure that serves to the internet: ${why}`);
  return new EventTunnelFailure(`the exposure could not ${command === "up" ? "serve" : "remove"} ${path}: ${why}`);
}

/**
 * Whether the exposure holds the receiver's loopback port at the funnel path AND has the port open to the internet (the exposure's internet is per port, not per path).
 * @param exposure the exposure to ask
 * @param mount the receiver's public address and its loopback port
 */
export function pathIsServed(exposure: Pick<Exposure, "portState">, mount: Mount): boolean {
  const state = exposure.portState(FUNNEL_PORT, mount.port, { path: pathOf(mount) });
  return state.kind === "ours" && state.funnel;
}

/**
 * Wait until the exposure says it can serve (tailscaled running, with a name), looking every {@link READY_POLL_MS}. Throws, with the exposure's last reason, when it is not ready within {@link READY_WAIT_MS}.
 * The unit's `After=tailscaled.service` orders against nothing in a user manager, so `up` waits for tailscaled to have a name rather than trust that order.
 * @param exposure the exposure to ask
 * @param deps the output and the sleep
 * @param deps.out where each line of output goes
 * @param deps.sleep waits between polls
 */
export async function waitUntilReady(exposure: Pick<Exposure, "readiness">, deps: { out: (line: string) => unknown, sleep: (ms: number) => Promise<void> }): Promise<void> {
  for (let waited = 0; ; waited += READY_POLL_MS) {
    if (await pollReadiness(exposure, deps, waited)) return;
  }
}

async function pollReadiness(exposure: Pick<Exposure, "readiness">, deps: { out: (line: string) => unknown, sleep: (ms: number) => Promise<void> }, waited: number): Promise<boolean> {
  const why = exposure.readiness();
  if (why === null) return true;
  if (waited >= READY_WAIT_MS) throw new EventTunnelFailure(`the exposure was not ready after ${READY_WAIT_MS / MS_PER_SECOND} s: ${why}`);
  if (waited === 0) deps.out(`the exposure is not ready (${why}): waiting up to ${READY_WAIT_MS / MS_PER_SECOND} s`);
  await deps.sleep(READY_POLL_MS);
  return false;
}

/**
 * The refusal of a host whose exposure serves nothing to the internet, naming the host files that were read: this process's, and the instance's when it is another file.
 * @param env the process environment, which names the host file
 * @param home the home directory the host files are under
 */
function loopbackOnly(env: NodeJS.ProcessEnv, home: string): EventTunnelFailure {
  const mine = hostFilePath(env, home);
  const instance = instanceHostFilePath(env, home);
  const files = mine === instance ? mine : `${mine} and the instance's ${instance}`;
  return refusal(`the events tunnel needs an exposure that serves to the internet: ${files} name no exposure but local, which serves on loopback only. Set tickets.providers.exposure.provider to tailscale in the instance's host file`);
}

/**
 * The newest deliveries GitHub recorded for the App's webhook: what the log says happened to each, with no payload.
 * A `ping` is answered 200 and never queued, so its proof is its status here and the receiver's heartbeat, while a `pull_request` is proven by its delivery id in the queue.
 * @param call the App's call state
 * @param options how many deliveries to list
 * @param options.count the number of deliveries, at most 100
 */
export async function recentDeliveries(call: Call, { count = DELIVERIES_PER_PAGE }: { count?: number } = {}): Promise<Delivery[]> {
  return listDeliveries(call, `per_page=${Math.min(Math.max(1, Math.trunc(count)), DELIVERIES_PER_PAGE_MAX)}`);
}

/**
 * The newest page of the deliveries GitHub recorded as failed for the App's webhook, newest first.
 * @param call the App's call state
 */
export function failedDeliveries(call: Call): Promise<Delivery[]> {
  return listDeliveries(call, `per_page=${DELIVERIES_PER_PAGE_MAX}&status=failure`);
}

/**
 * Asks GitHub to send a delivery again, under the same GUID. GitHub answers that it accepted the request, not that the delivery arrived.
 * @param call the App's call state
 * @param id the delivery's id, as the list gave it
 */
export async function redeliver(call: Call, id: string): Promise<void> {
  await callApp(call, { method: "POST", path: `/app/hook/deliveries/${id}/attempts`, answers: HTTP_ACCEPTED });
}

async function listDeliveries(call: Call, query: string): Promise<Delivery[]> {
  const list = await callApp(call, { method: "GET", path: `/app/hook/deliveries?${query}` });
  if (!Array.isArray(list)) throw new EventTunnelFailure("the delivery list is not a list");
  return list.map((entry: Record<string, unknown>) => ({
    id: String(entry.id), guid: String(entry.guid), event: String(entry.event), action: textOrNull(entry.action), status: String(entry.status),
    statusCode: Number(entry.status_code), deliveredAt: String(entry.delivered_at), redelivery: entry.redelivery === true,
  }));
}

/** `answers` is the status that means the call was done, 200 unless said. A call answered 202 has no body worth reading. */
type AppRequest = { method: string, path: string, body?: unknown, answers?: number };

async function callApp({ fetch, app, privateKey, now, apiBase = GITHUB_API }: Call, request: AppRequest): Promise<unknown> {
  const jwt = appJwt({ appId: app.appId, privateKey, now });
  const headers: Record<string, string> = { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  const reply = await sendRequest({ fetch, apiBase, headers, request });
  const text = await reply.text();
  const { answers = HTTP_OK } = request;
  if (reply.status !== answers) throw new EventTunnelFailure(`${request.method} ${request.path} answered ${reply.status}`);
  return answers === HTTP_ACCEPTED ? null : parseJsonOf(text, request);
}

async function sendRequest({ fetch, apiBase, headers, request }: { fetch: Fetch, apiBase: string, headers: Record<string, string>, request: { method: string, path: string, body?: unknown } }): Promise<Reply> {
  try {
    return await fetch(`${apiBase}${request.path}`, { method: request.method, headers, ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }) });
  } catch (cause) {
    throw new EventTunnelFailure(`${request.method} ${request.path} did not answer`, { cause });
  }
}

/** A `JSON.parse` reviver of `key` and `value` that keeps every `id` as the digits GitHub wrote, which `context` holds: a number past 2^53 would be read as its neighbour. */
const asWritten = (key: string, value: unknown, context?: { source?: string }): unknown => (key === "id" && typeof value === "number" ? context?.source ?? value : value);

function parseJsonOf(text: string, request: { method: string, path: string }): unknown {
  try {
    return JSON.parse(text, asWritten) as unknown;
  } catch (cause) {
    throw new EventTunnelFailure(`${request.method} ${request.path} answered something that is not JSON`, { cause });
  }
}

/**
 * The App's RS256 JWT, which authenticates it (not an installation) for the calls below. THE GITHUB PLUGIN'S MINTER SIGNS THE SAME JWT (`plugins/github/app-token.ts`), which is a program that imports nothing
 * of core, and core imports no plugin's code, so the signer is written twice until this file's GitHub calls move into the plugin with the event feed (A11-160, step 8): `app-token.test.ts` holds the two to one token.
 * @param input the App's identity and key, and the clock
 * @param input.appId the App's id, which is the JWT's issuer
 * @param input.privateKey the App's private key, in PEM
 * @param input.now the clock, in seconds
 */
export function appJwt({ appId, privateKey, now }: { appId: string, privateKey: string, now: number }): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({ iat: now - JWT_BACKDATE_SECONDS, exp: now + JWT_LIFETIME_SECONDS, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(privateKey);
  return `${header}.${claims}.${base64url(signature)}`;
}

/**
 * Sets where GitHub posts and what it signs with. Returns the URL GitHub now holds, which is the one thing worth quoting back (the secret is write-only there too).
 * Registration uses the App's own JWT, since GitHub takes these fields there and has no field for `active` or the subscribed events, which are set by hand in the App's settings.
 * @param call the App's call state
 * @param input the public URL and the secret
 * @param input.publicUrl the address GitHub posts to
 * @param input.secret the secret GitHub signs with
 */
export async function registerWebhook(call: Call, { publicUrl, secret }: { publicUrl: string, secret: string }): Promise<{ url: string }> {
  if (secret === "") throw new EventTunnelFailure("the secret is empty: refusing to set a webhook that signs with nothing");
  const config = await callApp(call, { method: "PATCH", path: "/app/hook/config", body: { url: publicUrl, content_type: "json", secret, insecure_ssl: "0" } }) as { url?: unknown };
  if (config.url !== publicUrl) throw new EventTunnelFailure(`GitHub answered with a webhook URL other than the one set`);
  return { url: publicUrl };
}

/**
 * The secret file's state after the call: `created` this time, or `kept` because one was already there (and is never read, rewritten or measured).
 * It never replaces an existing secret: a rotated one would break every delivery until the App's copy caught up. The secret appears in no output, argument or error here.
 * @param path the secret file's path
 * @param options the random source, injectable for a test
 * @param options.random returns a new secret
 */
export function ensureSecretFile(path: string, { random = () => randomBytes(SECRET_BYTES).toString("hex") }: { random?: () => string } = {}): "created" | "kept" {
  if (existsSync(path)) return "kept";
  mkdirSync(dirname(path), { recursive: true, mode: SECRET_DIR_MODE });
  const scratch = `${path}.${process.pid}.${randomUUID()}`;
  writeFileSync(scratch, `${random()}\n`, { mode: SECRET_FILE_MODE });
  renameSync(scratch, path);
  return "created";
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
