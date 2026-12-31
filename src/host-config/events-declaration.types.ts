import type { HostConfigRefusalError } from "./declaration-fields.ts";

/** The webhook receiver the gate listens on: its loopback port, the path of its secret, and the tunnel that exposes it. */
export type EventsReceiver = { port: number, secretPath: string, tunnel: "cloudflare" | "tailscale" };

/** How GitHub reaches the receiver (a11ign/a11ign#5197): `tailscale-funnel` serves its loopback port at `publicUrl`; `none` (the default, and an absent key) exposes nothing. */
export type EventsTunnel = "tailscale-funnel" | "none";

/** The tunnel facts of an `events` block: the tunnel, and the public URL it serves at. */
export type EventsTunnelFacts = { tunnel?: EventsTunnel, publicUrl?: string };

/** How the gate learns of changes: by polling (`poll`), or by a webhook receiver (`webhook`). */
export type EventsDeclaration =
  | ({ source: "poll", reconcileMinutes?: number, receiver?: Readonly<EventsReceiver> } & EventsTunnelFacts)
  | ({ source: "webhook", receiver: Readonly<EventsReceiver>, reconcileMinutes: number } & EventsTunnelFacts);

/** Builds the refusal for a value that is not right, given why it is not. */
export type RefusalMaker = (why: string) => HostConfigRefusalError;
