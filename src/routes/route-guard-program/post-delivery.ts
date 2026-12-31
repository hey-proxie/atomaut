/** Where the day's post goes on this host: the messenger when messaging is configured, the tracker epic when it is not. */
import { homedir } from "node:os";

import type { Delivery } from "../../decision-confidence-post.types.ts";
import { createLedger } from "../../messaging/ledger/ledger.ts";
import { rows } from "../../plugins/rows.ts";
import type { MessengerDeliveryInput } from "../route-guard.types.ts";
import { cannot } from "./cannot-read.ts";

const GH_TIMEOUT_MS = 60_000;
/** What `execFileSync` let a program print before it cut it off (1 MiB), which the post has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The delivery of the day's post on the host this process runs on, which `now` is the time of. `checkout` is the host's project checkout, `HOME_CHECKOUT` unless a test says otherwise.
 * A ticket-only host has no tracker epic and installs no unit of this, so it stops before any read.
 */
export async function deliveryFromHost(now: number, checkout?: string): Promise<Delivery> {
  const { TICKET_HOST_NO_TRACKER_TO_POST, TICKET_ONLY_CHECKOUT } = await import("../../messaging/config.ts");
  const hostCheckout = checkout ?? (await homeCheckout());
  return hostCheckout === TICKET_ONLY_CHECKOUT ? cannot(TICKET_HOST_NO_TRACKER_TO_POST) : projectDelivery(now, hostCheckout);
}

/** The host's project checkout, read when the caller names none. */
async function homeCheckout(): Promise<string> {
  const { HOME_CHECKOUT } = await import("../../project/project-config.ts");
  return HOME_CHECKOUT;
}

/**
 * Copied from `decision-confidence-post.ts`: its `messengerDelivery` and `deliveryFromHost` are copied here because that file does not export `messengerDelivery` and is outside this row's Region.
 * @param now the time the delivery is decided at
 * @param checkout the host checkout whose messaging config is read
 */
async function projectDelivery(now: number, checkout: string): Promise<Delivery> {
  const config = await readConfigOrCannot(checkout);
  const { trackerRepository, defaultLedgerPath } = await import("../../messaging/ledger/state.ts");
  if (!config.enabled) return { via: "tracker", repo: trackerRepository(checkout), run: rows().runnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: EXEC_FILE_BUFFER }) };
  return messengerDelivery({ config, now, defaultLedgerPath });
}

/** `checkout` is the host's checkout. A declaration that cannot be read is not "no messaging configured": the epic is for the second, and posting there would hide the first. */
async function readConfigOrCannot(checkout: string) {
  const { readMessagingConfig } = await import("../../messaging/config.ts");
  const { MessagingConfigRefusalError } = await import("../../messaging/config/refusal.ts");
  try {
    return readMessagingConfig(checkout);
  } catch (error) {
    if (error instanceof MessagingConfigRefusalError) return cannot(error.message);
    throw error;
  }
}

async function messengerDelivery({ config, now, defaultLedgerPath }: MessengerDeliveryInput): Promise<Delivery> {
  const { SecretFileRefusalError } = await import("../../messaging/providers/secret.ts");
  const { messagingProvider } = await import("../../messaging/providers/plugin.ts");
  try {
    const provider = await messagingProvider(config, { log: (line: string) => process.stderr.write(`${line}\n`) });
    return { via: "messenger", provider, ledger: createLedger({ path: defaultLedgerPath(homedir(), process.env), now: () => now }) };
  } catch (error) {
    if (error instanceof SecretFileRefusalError) return cannot(error.message);
    throw error;
  }
}
