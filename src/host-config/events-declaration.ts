/**
 * How a host's `events` block is read: whether the gate learns of changes by polling or by a webhook receiver, the receiver's port and secret, and the tunnel that exposes it (#977, a11ign/a11ign#5197).
 * A leaf: it imports only the field readers of `declaration-fields.ts`.
 */
import { HostConfigRefusal, requiredObject, requiredPath, requiredString } from "./declaration-fields.ts";

export type EventsReceiver = { port: number, secretPath: string, tunnel: "cloudflare" | "tailscale" };
/** How GitHub reaches the receiver (a11ign/a11ign#5197): `tailscale-funnel` serves its loopback port at `publicUrl`; `none` (the default, and an absent key) exposes nothing. */
export type EventsTunnel = "tailscale-funnel" | "none";
export const EVENTS_TUNNELS = Object.freeze(["tailscale-funnel", "none"] as const);
type EventsTunnelFacts = { tunnel?: EventsTunnel, publicUrl?: string };
export type EventsDeclaration =
  | ({ source: "poll", reconcileMinutes?: number, receiver?: Readonly<EventsReceiver> } & EventsTunnelFacts)
  | ({ source: "webhook", receiver: Readonly<EventsReceiver>, reconcileMinutes: number } & EventsTunnelFacts);

const POLL: Readonly<EventsDeclaration> = Object.freeze({ source: "poll" });
/** The reconcile interval a `webhook` host gets when it names none: the one stated default. A `poll` host has no default and reads none. */
export const DEFAULT_RECONCILE_MINUTES = 20;

const PUBLIC_URL_PATH = /^\/[A-Za-z0-9_.~-]+(?:\/[A-Za-z0-9_.~-]+)*$/;

/**
 * HOW THE GATE LEARNS OF CHANGES (#977, a11ign/a11ign#5043): `poll`, the default and today's behaviour, or `webhook`, which names the local receiver
 * GitHub's deliveries reach. ABSENT is `{ source: "poll" }`, and so is a block that names no `source`. Nothing reads this yet: it is the declaration
 * the later rows read. Refused by field name: a `source` that is neither, a `webhook` with no `receiver` (and a `poll` with one, which would be ignored),
 * a receiver whose `port` is not 1024-65535, whose `secretPath` is not an absolute path (the path only; the reader never opens it), or whose `tunnel`
 * is not `cloudflare` or `tailscale`, and a `reconcileMinutes` that is not a positive integer. No port, path or tunnel is ever defaulted.
 * @param host @param {string} source @returns {Readonly<EventsDeclaration>}
 */
export function readEvents(host: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  if (!Object.hasOwn(host, "events")) return POLL;
  const events = requiredObject(host.events, "events", source);
  const kind = Object.hasOwn(events, "source") ? requiredString({ from: events, name: "source", at: "events.", source }) : "poll";
  if (kind !== "poll" && kind !== "webhook") {
    throw new HostConfigRefusal("events.source", `it must be "poll" or "webhook", not ${JSON.stringify(kind)}`, { source });
  }
  if (kind === "poll") return readPollEvents(events, source);
  return readWebhookEvents(events, source);
}

/**
 * The declaration of a `poll` host. A poll host that opens the funnel runs the receiver too, so the feed is proven BEFORE the gate reads it (a11ign/a11ign#5197). A receiver is read under any named `tunnel`, `none` included,
 * so the revert is the one word and not a second edit; under `poll` with no `tunnel` at all it would be ignored, and is refused as it was.
 * @param events the host's `events` block, already known to be an object
 * @param source where the block came from, for refusal messages
 */
function readPollEvents(events: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  const reconcileMinutes = readReconcileMinutes(events, source);
  const tunnelFacts = readTunnelFacts(events, source);
  const funnel = tunnelFacts.tunnel === "tailscale-funnel";
  if (Object.hasOwn(events, "receiver") && !Object.hasOwn(events, "tunnel")) throw new HostConfigRefusal("events.receiver", "it names a receiver, and `source` is `poll` with no `tunnel`, so it would be ignored", { source });
  const receiver = funnel || Object.hasOwn(events, "receiver") ? readDeclaredReceiver(events, source, "a `tailscale-funnel` tunnel needs the receiver it exposes") : undefined;
  if (reconcileMinutes === undefined && receiver === undefined && Object.keys(tunnelFacts).length === 0) return POLL;
  return Object.freeze({ source: "poll", ...(reconcileMinutes === undefined ? {} : { reconcileMinutes }), ...(receiver === undefined ? {} : { receiver }), ...tunnelFacts });
}

/**
 * The declaration of a `webhook` host, whose deliveries reach a receiver it names.
 * @param events the host's `events` block, already known to be an object
 * @param source where the block came from, for refusal messages
 */
function readWebhookEvents(events: Record<string, unknown>, source: string): Readonly<EventsDeclaration> {
  const reconcileMinutes = readReconcileMinutes(events, source);
  const tunnelFacts = readTunnelFacts(events, source);
  const receiver = readDeclaredReceiver(events, source, "a `webhook` source needs the receiver its deliveries reach");
  return Object.freeze({ source: "webhook", receiver, reconcileMinutes: reconcileMinutes ?? DEFAULT_RECONCILE_MINUTES, ...tunnelFacts });
}

/**
 * @param events the host's `events` block
 * @param source the file the value came from
 * @param why what the receiver is needed for, for refusals
 * @returns the receiver
 */
function readDeclaredReceiver(events: Record<string, unknown>, source: string, why: string): Readonly<EventsReceiver> {
  if (!Object.hasOwn(events, "receiver")) throw new HostConfigRefusal("events.receiver", `it is missing; ${why}`, { source });
  return readReceiver(requiredObject(events.receiver, "events.receiver", source), source);
}

/**
 * @param receiver the `events.receiver` block
 * @param source the file the value came from
 * @returns the receiver
 */
function readReceiver(receiver: Record<string, unknown>, source: string): Readonly<EventsReceiver> {
  const port = readReceiverPort(receiver, source);
  const secretPath = requiredPath({ from: receiver, name: "secretPath", at: "events.receiver.", source });
  const tunnel = readReceiverTunnel(receiver, source);
  return Object.freeze({ port, secretPath, tunnel });
}

/**
 * @param receiver the `events.receiver` block
 * @param source the file the value came from
 * @returns the port, an integer from 1024 to 65535
 */
function readReceiverPort(receiver: Record<string, unknown>, source: string): number {
  const port = receiver.port;
  const isInvalidPort = typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535;
  if (isInvalidPort) {
    const why = Object.hasOwn(receiver, "port") ? `it must be an integer from 1024 to 65535, not ${JSON.stringify(port)}` : "it is missing";
    throw new HostConfigRefusal("events.receiver.port", why, { source });
  }
  return port;
}

/**
 * @param receiver the `events.receiver` block
 * @param source the file the value came from
 * @returns the tunnel the receiver is exposed by
 */
function readReceiverTunnel(receiver: Record<string, unknown>, source: string): "cloudflare" | "tailscale" {
  const tunnel = requiredString({ from: receiver, name: "tunnel", at: "events.receiver.", source });
  if (tunnel !== "cloudflare" && tunnel !== "tailscale") {
    throw new HostConfigRefusal("events.receiver.tunnel", `it must be "cloudflare" or "tailscale", not ${JSON.stringify(tunnel)}`, { source });
  }
  return tunnel;
}

/**
 * THE TUNNEL'S FACTS (a11ign/a11ign#5197): `tunnel` (`tailscale-funnel` or `none`; absent is `none`, and is left absent so a host that names neither reads as it always did) and `publicUrl`, the
 * address GitHub posts to. Funnel serves ONE https port (443) at a path, so `publicUrl` must be `https://<host>/<path>`: no port, no query, a path whose characters a unit line carries.
 * A funnel with no `publicUrl` is refused (nothing names the path), and so is one whose receiver's own `tunnel` is not `tailscale` (two declarations of one tunnel that disagree).
 * `publicUrl` on a `none` host is read and unused, so the revert is the one word `none` and not a second edit.
 * @param events the host's `events` block
 * @param source the file the value came from
 * @returns the tunnel facts
 */
function readTunnelFacts(events: Record<string, unknown>, source: string): EventsTunnelFacts {
  const facts: EventsTunnelFacts = {};
  const tunnel = readTunnelName(events, source);
  if (tunnel !== undefined) facts.tunnel = tunnel;
  if (Object.hasOwn(events, "publicUrl")) facts.publicUrl = readPublicUrl(events.publicUrl, source);
  if (facts.tunnel !== "tailscale-funnel") return facts;
  if (facts.publicUrl === undefined) throw new HostConfigRefusal("events.publicUrl", "it is missing; a `tailscale-funnel` tunnel serves the receiver at a path, and nothing else names it", { source });
  refuseFunnelWithOtherTunnel(events, source);
  return facts;
}

/**
 * @param events the host's `events` block
 * @param source the file the value came from
 * @returns the tunnel as written, or undefined when the block names none
 */
function readTunnelName(events: Record<string, unknown>, source: string): EventsTunnel | undefined {
  if (!Object.hasOwn(events, "tunnel")) return undefined;
  const tunnel = events.tunnel;
  if (!EVENTS_TUNNELS.includes(tunnel as EventsTunnel)) {
    throw new HostConfigRefusal("events.tunnel", `it must be "tailscale-funnel" or "none", not ${JSON.stringify(tunnel)}`, { source });
  }
  return tunnel as EventsTunnel;
}

/**
 * A `tailscale-funnel` tunnel and a receiver that names another tunnel disagree about one tunnel, so the block is refused.
 * @param events the host's `events` block
 * @param source the file the value came from
 */
function refuseFunnelWithOtherTunnel(events: Record<string, unknown>, source: string): void {
  const receiver = Object.hasOwn(events, "receiver") ? requiredObject(events.receiver, "events.receiver", source) : undefined;
  if (receiver !== undefined && receiver.tunnel !== "tailscale") {
    throw new HostConfigRefusal("events.receiver.tunnel", `it must be "tailscale" when \`events.tunnel\` is "tailscale-funnel", not ${JSON.stringify(receiver.tunnel)}`, { source });
  }
}

/**
 * @param value the `publicUrl` as written
 * @param source the file the value came from
 * @returns the release the checkout follows
 */
function readPublicUrl(value: unknown, source: string): string {
  const refuse = (why: string) => new HostConfigRefusal("events.publicUrl", `${why}, not ${JSON.stringify(value)}`, { source });
  if (typeof value !== "string") throw refuse("it must be a string `https://<host>/<path>`");
  const url = parsePublicUrl(value, refuse);
  if (isNonPublicUrl(url, value)) {
    throw refuse("it must be exactly `https://<host>/<path>` with no port, query, credentials or trailing slash");
  }
  return value;
}

/**
 * @param value the `publicUrl` as written, a string
 * @param refuse the refusal for a value that is not a URL
 * @returns the URL the value parses to
 */
function parsePublicUrl(value: string, refuse: (why: string) => HostConfigRefusal): URL {
  try {
    return new URL(value);
  } catch {
    throw refuse("it must be a URL `https://<host>/<path>`");
  }
}

/**
 * @param url the URL the `publicUrl` parses to
 * @param value the `publicUrl` as written
 * @returns whether the URL is anything but `https://<host>/<path>` written exactly
 */
function isNonPublicUrl(url: URL, value: string): boolean {
  return url.protocol !== "https:" || url.port !== "" || url.search !== "" || url.hash !== "" || url.username !== "" || !PUBLIC_URL_PATH.test(url.pathname) || value !== url.href;
}

/**
 * @param events the host's `events` block
 * @param source the file the value came from
 * @returns the whole minutes, or undefined when none is declared
 */
function readReconcileMinutes(events: Record<string, unknown>, source: string): number | undefined {
  if (!Object.hasOwn(events, "reconcileMinutes")) return undefined;
  const value = events.reconcileMinutes;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new HostConfigRefusal("events.reconcileMinutes", `it must be a positive whole number of minutes, not ${JSON.stringify(value)}`, { source });
  }
  return value;
}
