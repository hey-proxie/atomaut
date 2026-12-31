/**
 * This file runs no `tailscale`: the exposure plugin does the serving, and a host on `local` refuses by name.
 */
import { createSign, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { AppJwtInput, AppRequest, Call, Declared, DeliverRecentInput, Delivery, Fetch, FunnelFacts, HostDeclaration, JsonNumberContext, NowClock, OutLine, ReadHost, RecentDeliveriesOptions, RegisterWebhookInput, Reply, RequestTarget, Runtime, SchedulerIdentity, SecretFileOptions, SendRequestInput, TunnelDependencies, WebhookConfigReply, WebhookReply } from "../event-tunnel.types.ts";
import { REFUSED_EXIT } from "../install/service/refused-exit.ts";
import { hostExposure } from "../plugins/activation/host-exposure.ts";
import { EventTunnelFailureError, exitAfter, refusal } from "./failure.ts";
import { changeTunnel } from "./funnel.ts";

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
/** What the App must subscribe to (the row's step 4c): the receiver stores the first eight; `status` and `push` are accepted and ignored (202), so the gate does not read them yet. */
export const SUBSCRIBED_EVENTS = Object.freeze(["Pull request", "Pull request review", "Check run", "Check suite", "Workflow run", "Status", "Issues", "Issue comment", "Merge group", "Push"]);

const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/**
 * One delivery as a line a person can quote: the GUID is `X-GitHub-Delivery`, which is the `deliveryId` the receiver queues.
 * @param delivery the delivery as GitHub listed it
 */
export const deliveryLine = (delivery: Delivery) =>
  `${delivery.deliveredAt} ${delivery.guid} ${delivery.event}${delivery.action === null ? "" : `.${delivery.action}`} ${delivery.statusCode} ${delivery.status}${delivery.redelivery ? " (redelivery)" : ""}`;

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export const realFetch: Fetch = (url, init) => globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

/** This process's host declaration. The reader is imported on first need: a usage line needs none. */
const homeHost = async (): Promise<unknown> => {
  const { homeHostConfig } = await import("../host/host-config.ts");
  return homeHostConfig();
};

export async function main(argv: string[], dependencies: TunnelDependencies = {}): Promise<number> {
  const { out = (line: string) => process.stdout.write(`${line}\n`), fetch = realFetch, now = () => Math.floor(Date.now() / 1000), exposure = hostExposure, sleep = realSleep, readHost = homeHost } = dependencies;
  const [command] = argv;
  return isKnownCommand(command) ? runCommand(command, readHost, { out, fetch, now, exposure, sleep }) : usageRefusal(out);
}

async function runCommand(command: string | undefined, readHost: ReadHost, runtime: Runtime): Promise<number> {
  try {
    const host = await readHost() as Parameters<typeof declaredTunnel>[0];
    return command === "deliveries" ? deliveriesFrom(host, runtime) : await commandOn(command, host, runtime);
  } catch (error) {
    runtime.out(Error.isError(error) ? error.message : String(error));
    return exitAfter(command, error);
  }
}

function usageRefusal(out: OutLine): number {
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
  const webhook = await registerWebhook(call, { publicUrl: declared.publicUrl, secret: readFileSync(declared.secretPath, "utf8").trim() });
  out(`webhook url set: ${webhook.url}`);
  out(`still the chairman's clicks (the API has no field for them): Webhook Active, and subscribe to ${SUBSCRIBED_EVENTS.join(", ")}`);
  return 0;
}

function callOf({ app }: Declared, fetch: Fetch, now: NowClock): Call {
  return { fetch, app, privateKey: readFileSync(app.keyPath, "utf8"), now: now() };
}

async function deliverRecent({ call, out }: DeliverRecentInput): Promise<number> {
  const deliveries = await recentDeliveries(call);
  for (const delivery of deliveries) out(deliveryLine(delivery));
  return 0;
}

/** Whether `command` is one of the four the tunnel answers: anything else is the usage line's. */
function isKnownCommand(command: string | undefined): boolean {
  return command !== undefined && ["register", "deliveries", "up", "down"].includes(command);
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
export function declaredTunnel(host: HostDeclaration): Declared {
  const scheduler = host.github?.identity?.scheduler as SchedulerIdentity | undefined;
  if (scheduler?.mode !== "github-apps" || !scheduler.appId || !scheduler.keyPath) {
    throw new EventTunnelFailureError("`github.identity.scheduler` is not a `github-apps` identity with an appId and keyPath: there is no App to register");
  }
  const { events } = host;
  if (events?.tunnel !== "tailscale-funnel" || events.publicUrl === undefined || events.receiver === undefined) {
    throw new EventTunnelFailureError("`events.tunnel` is not `tailscale-funnel` with a `publicUrl` and a `receiver`: nothing is exposed to register");
  }
  return { app: { appId: scheduler.appId, keyPath: scheduler.keyPath }, publicUrl: events.publicUrl, secretPath: events.receiver.secretPath };
}

/**
 * The two facts the funnel needs, or a refusal naming what is missing. Shares `declaredTunnel`'s reading of `events`.
 * @param host the host declaration
 */
export function funnelFacts(host: Parameters<typeof declaredTunnel>[0]): FunnelFacts {
  const { events } = host;
  if (events?.tunnel !== "tailscale-funnel" || events.publicUrl === undefined || events.receiver === undefined) {
    throw refusal("`events.tunnel` is not `tailscale-funnel` with a `publicUrl` and a `receiver`: nothing is exposed to serve");
  }
  return { publicUrl: events.publicUrl, port: events.receiver.port };
}

/**
 * The newest deliveries GitHub recorded for the App's webhook: what the log says happened to each, with no payload.
 * A `ping` is answered 200 and never queued, so its proof is its status here and the receiver's heartbeat, while a `pull_request` is proven by its delivery id in the queue.
 * @param call the App's call state
 * @param options how many deliveries to list
 * @param options.count the number of deliveries, at most 100
 */
export async function recentDeliveries(call: Call, { count = DELIVERIES_PER_PAGE }: RecentDeliveriesOptions = {}): Promise<Delivery[]> {
  const perPage = Math.min(Math.max(1, Math.trunc(count)), DELIVERIES_PER_PAGE_MAX);
  return listDeliveries(call, `per_page=${perPage}`);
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
  if (!Array.isArray(list)) throw new EventTunnelFailureError("the delivery list is not a list");
  return list.map((entry: Record<string, unknown>) => ({
    id: String(entry.id), guid: String(entry.guid), event: String(entry.event), action: textOrNull(entry.action), status: String(entry.status),
    statusCode: Number(entry.status_code), deliveredAt: String(entry.delivered_at), redelivery: entry.redelivery === true,
  }));
}

async function callApp({ fetch, app, privateKey, now, apiBase = GITHUB_API }: Call, request: AppRequest): Promise<unknown> {
  const jwt = appJwt({ appId: app.appId, privateKey, now });
  const headers: Record<string, string> = { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  const reply = await sendRequest({ fetch, apiBase, headers, request });
  const text = await reply.text();
  const { answers = HTTP_OK } = request;
  if (reply.status !== answers) throw new EventTunnelFailureError(`${request.method} ${request.path} answered ${reply.status}`);
  return answers === HTTP_ACCEPTED ? null : parseJsonOf(text, request);
}

async function sendRequest({ fetch, apiBase, headers, request }: SendRequestInput): Promise<Reply> {
  try {
    return await fetch(`${apiBase}${request.path}`, { method: request.method, headers, ...(request.body !== undefined && { body: JSON.stringify(request.body) }) });
  } catch (error) {
    throw new EventTunnelFailureError(`${request.method} ${request.path} did not answer`, { cause: error });
  }
}

/** A `JSON.parse` reviver of `key` and `value` that keeps every `id` as the digits GitHub wrote, which `context` holds: a number past 2^53 would be read as its neighbour. */
const asWritten = (key: string, value: unknown, context?: JsonNumberContext): unknown => (key === "id" && typeof value === "number" ? context?.source ?? value : value);

function parseJsonOf(text: string, request: RequestTarget): unknown {
  try {
    return JSON.parse(text, asWritten) as unknown;
  } catch (error) {
    throw new EventTunnelFailureError(`${request.method} ${request.path} answered something that is not JSON`, { cause: error });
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
export function appJwt({ appId, privateKey, now }: AppJwtInput): string {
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
export async function registerWebhook(call: Call, { publicUrl, secret }: RegisterWebhookInput): Promise<WebhookReply> {
  if (secret === "") throw new EventTunnelFailureError("the secret is empty: refusing to set a webhook that signs with nothing");
  const config = await callApp(call, { method: "PATCH", path: "/app/hook/config", body: { url: publicUrl, content_type: "json", secret, insecure_ssl: "0" } }) as WebhookConfigReply;
  if (config.url !== publicUrl) throw new EventTunnelFailureError(`GitHub answered with a webhook URL other than the one set`);
  return { url: publicUrl };
}

/**
 * The secret file's state after the call: `created` this time, or `kept` because one was already there (and is never read, rewritten or measured).
 * It never replaces an existing secret: a rotated one would break every delivery until the App's copy caught up. The secret appears in no output, argument or error here.
 * @param path the secret file's path
 * @param options the random source, injectable for a test
 * @param options.random returns a new secret
 */
export function ensureSecretFile(path: string, { random = () => randomBytes(SECRET_BYTES).toString("hex") }: SecretFileOptions = {}): "created" | "kept" {
  if (existsSync(path)) return "kept";
  mkdirSync(dirname(path), { recursive: true, mode: SECRET_DIR_MODE });
  const scratch = `${path}.${process.pid}.${randomUUID()}`;
  writeFileSync(scratch, `${random()}\n`, { mode: SECRET_FILE_MODE });
  renameSync(scratch, path);
  return "created";
}
