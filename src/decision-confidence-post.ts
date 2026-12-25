import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "./lib/cli-flags.ts";
import { createMessenger } from "./messaging/core.ts";
import type { MessagingOff, MessagingOn } from "./messaging/config.ts";
import { createLedger } from "./messaging/ledger/ledger.ts";
import { AUDIENCE } from "./messaging/providers/provider-contract.ts";
import { confidenceReading, DEFAULT_WINDOW_MS } from "./decisions/provider-confidence.ts";
import type { ConfidenceReading } from "./decisions/provider-confidence.types.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";

/** The epic the reading is posted on while no messaging is configured. */
export const TRACKER_EPIC = 4627;
/**
 * A question is over the line when MORE than `share` of at least `minDecisions` decisions were held back by the floor. This copies the line of `provider-low-confidence.ts`, which is not merged: import its constants from there once it lands, rather than keep a second copy.
 */
export const LOW_CONFIDENCE_LINE = Object.freeze({ minDecisions: 20, share: 0.3 });
/**
 * The existing kind this rides on, keyed `summary:provider-confidence:<day>`. `summary` is the one silent kind: a reading is not news that should buzz, so it is never reminded and has no hold-down.
 * A kind of its own would change `event.ts`, `core.ts` and `audience.test.ts`.
 */
export const POST_KIND = "summary";
/** This kind is for the chairman to be told, never asked: an announcement needs no reply. */
export const CONFIDENCE_CONFIG = Object.freeze({ kinds: Object.freeze({ [POST_KIND]: Object.freeze({ audience: AUDIENCE.announcement }) }) });

const PERCENT = 100;
const DAY_LENGTH = 10;
const MINUTE_LENGTH = 16;
const EMPTY_READING = "no provider decisions in the window";
const NOTHING_ASKED = "Told, not asked: nothing here needs an answer.";
const GH_TIMEOUT_MS = 60_000;

export type Destination = "channel" | "chairman-chat" | "tracker-comment";
export type MessengerConfig = NonNullable<Parameters<typeof createMessenger>[0]["config"]>;
export type Delivery =
  | { via: "messenger"; provider: Parameters<typeof createMessenger>[0]["provider"]; ledger: ReturnType<typeof createLedger>; config?: MessengerConfig }
  | { via: "tracker"; repo: string; run: RowsRun };
export type PostInput = { reading: ConfidenceReading; providerDeclared: boolean; delivery: Delivery; now: number };
export type PostResult =
  | { posted: true; destination: Destination; ref: string; key: string; text: string }
  | { posted: false; why: "no-provider" | "already-posted" | "not-sent"; detail?: string };

const utcDay = (at: number): string => new Date(at).toISOString().slice(0, DAY_LENGTH);
const minute = (at: number): string => `${new Date(at).toISOString().slice(0, MINUTE_LENGTH)}Z`;
const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;
const figure = (value: number | undefined): string => (value === undefined ? "-" : value.toFixed(2));

const markerFor = (day: string): string => `<!-- decision-confidence-post: ${day} -->`;

const EXIT = { POSTED_OR_NOTHING_TO_DO: 0, NOT_SENT: 1, CANNOT_POST: 2 };

/**
 * Host modules are imported only when they are needed: imported up front, the reading and its test would refuse on a machine with no `ATOMAUT_HOST`.
 */
async function main(): Promise<void> {
  refuseUnknownFlags(["--log="], { entry: import.meta.url, command: "node src/decision-confidence-post.ts" });
  const now = Date.now();
  if (!await providerIsDeclared()) process.exit(EXIT.POSTED_OR_NOTHING_TO_DO);
  const reading = confidenceReading(readLog(await logPath()), { now, windowMs: DEFAULT_WINDOW_MS });
  const result = await postConfidenceReading({ reading, providerDeclared: true, delivery: await deliveryFromHost(now), now });
  if (result.posted) process.stdout.write(`posted: ${result.destination} ${result.ref}\n`);
  else process.stdout.write(`not posted: ${result.why}${result.detail === undefined ? "" : ` (${result.detail})`}\n`);
  process.exit(result.posted || result.why === "already-posted" ? EXIT.POSTED_OR_NOTHING_TO_DO : EXIT.NOT_SENT);
}

/**
 * The delivery of the day's post on the host this process runs on, which `now` is the time of. `checkout` is the host's project checkout, `HOME_CHECKOUT` unless a test says otherwise.
 * A ticket-only host has no tracker epic and installs no unit of this, so it stops before any read.
 */
export async function deliveryFromHost(now: number, checkout?: string): Promise<Delivery> {
  const { TICKET_HOST_NO_TRACKER_TO_POST, TICKET_ONLY_CHECKOUT } = await import("./messaging/config.ts");
  const hostCheckout = checkout ?? (await import("./project/project-config.ts")).HOME_CHECKOUT;
  return hostCheckout === TICKET_ONLY_CHECKOUT ? cannotPost(TICKET_HOST_NO_TRACKER_TO_POST) : projectDelivery(now, hostCheckout);
}

/**
 * A declaration that cannot be read is not "no messaging configured": posting to the epic would hide the first.
 * @param now the time of the post
 * @param checkout the host's project checkout
 */
async function projectDelivery(now: number, checkout: string): Promise<Delivery> {
  const messagingConfig = await import("./messaging/config.ts");
  const { trackerRepo } = await import("./messaging/ledger/state.ts");
  const config = readConfigOrRefuse(messagingConfig, checkout);
  if (!config.enabled) {
    return { via: "tracker", repo: trackerRepo(checkout), run: (args) => rows().runnerWith({ timeoutMs: GH_TIMEOUT_MS })(args) };
  }
  return messengerDelivery({ config, now });
}

function readConfigOrRefuse(messagingConfig: typeof import("./messaging/config.ts"), checkout: string): MessagingOff | MessagingOn {
  try {
    return messagingConfig.readMessagingConfig(checkout);
  } catch (error) {
    if (error instanceof messagingConfig.MessagingConfigRefusal) return cannotPost(error.message);
    throw error;
  }
}

function cannotPost(message: string): never {
  process.stderr.write(`CANNOT POST: ${message}\n`);
  process.exit(EXIT.CANNOT_POST);
}

/**
 * Messaging configured: the same provider `messaging:watch` builds, plus the channel when `announcementsFile` is declared.
 * A refused secret file is a post that cannot be made, so it exits 2 rather than throw.
 * @param options the messaging config and the time of the post
 * @param options.config the messaging declaration, already read and enabled
 * @param options.now the time of the post
 */
async function messengerDelivery({ config, now }: { config: MessagingOn; now: number }): Promise<Delivery> {
  const secret = await import("./messaging/providers/secret.ts");
  const { defaultLedgerPath } = await import("./messaging/ledger/state.ts");
  const plugin = await import("./messaging/providers/plugin.ts");
  const provider = await providerOrRefuse(plugin, secret, config);
  return { via: "messenger", provider, ledger: createLedger({ path: defaultLedgerPath(homedir()), now: () => now }) };
}

async function providerOrRefuse(plugin: typeof import("./messaging/providers/plugin.ts"), secret: typeof import("./messaging/providers/secret.ts"), config: MessagingOn) {
  try {
    return await plugin.messagingProvider(config, { log: (line: string) => process.stderr.write(`${line}\n`) });
  } catch (error) {
    if (error instanceof secret.SecretFileRefusal) return cannotPost(error.message);
    throw error;
  }
}

async function logPath(): Promise<string> {
  const given = flagValue(process.argv, "log");
  if (given !== undefined) return given;
  const { stateEntryPath } = await import("./host/host-config.ts");
  const { decisionLogPathFrom } = await import("./decisions/decision-provider.ts");
  return decisionLogPathFrom(stateEntryPath("wake-ledger"));
}

/**
 * No provider declared means no message, comment, ledger line or output. A declaration that cannot be read is refused, not taken for no provider.
 */
async function providerIsDeclared(): Promise<boolean> {
  try {
    return (await import("./host/host-config.ts")).homeHostConfig().triage?.provider === "jev";
  } catch (error) {
    return cannotPost(`the host declaration could not be read (${(error as Error)?.name ?? "unknown error"}), so whether a provider is declared is not known and nothing was posted.`);
  }
}

/**
 * An absent log is the provider never having been asked; any other failure to read it is not that.
 * @param path the decision log file
 */
function readLog(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch (error) {
    if ((error as { code?: string })?.code === "ENOENT") return [];
    return cannotPost(`the decision log could not be read (${(error as { code?: string })?.code ?? "unknown error"}). That is a failed read, NOT a provider asked nothing.`);
  }
}

/**
 * THE POST: nothing without a provider; otherwise one announcement for the UTC day of `now`, wherever the delivery sends it.
 * The route is read off the provider and the ledger line, never decided here a second time. A restart, a second host or a tick a minute later posts nothing twice, because the state is where the post is.
 * @param input the reading, whether a provider is declared, the delivery and the time of the post
 * @param input.reading the confidence reading of the window
 * @param input.providerDeclared whether a provider is declared
 * @param input.delivery where the post goes
 * @param input.now the time of the post
 */
export async function postConfidenceReading({ reading, providerDeclared, delivery, now }: PostInput): Promise<PostResult> {
  if (!providerDeclared) return { posted: false, why: "no-provider" };
  const day = utcDay(now);
  const text = renderConfidencePost(reading);
  if (delivery.via === "tracker") return postToTracker({ delivery, text, day });
  return postThroughMessenger({ delivery, key: `${POST_KIND}:provider-confidence:${day}`, text, now });
}

/**
 * THE MESSAGE: one short text per day, the same shape on a quiet day, so a day that changed nothing still says so. Every `?` in it is removed at the end, because a question name or a log-derived string is
 * data and the one property this text must have is that it asks nothing.
 * @param reading the confidence reading of the window
 * @param line the line a question must be over to be named
 */
export function renderConfidencePost(reading: ConfidenceReading, line = LOW_CONFIDENCE_LINE): string {
  const lines = [`Provider confidence, ${minute(reading.since)} to ${minute(reading.until)}`];
  if (reading.rows.length === 0) lines.push(EMPTY_READING);
  else lines.push(...reading.rows.map(rowText), `${reading.decisions} decision${reading.decisions === 1 ? "" : "s"} asked in the window.`, lineText(questionsOverTheLine(reading, line), line));
  const { count } = reading.unreadable;
  if (count > 0) lines.push(`${count} log line${count === 1 ? "" : "s"} could not be read and ${count === 1 ? "is" : "are"} not in this reading.`);
  lines.push(NOTHING_ASKED);
  return lines.join("\n").replaceAll("?", "");
}

function lineText(over: readonly string[], line: typeof LOW_CONFIDENCE_LINE): string {
  const rule = `more than ${percent(line.share)} under the floor on at least ${line.minDecisions} asked`;
  return over.length === 0 ? `No question is over the line (${rule}).` : `Over the line (${rule}): ${over.join(", ")}.`;
}

function rowText(row: ConfidenceReading["rows"][number]): string {
  const floor = row.floor === undefined ? "the floor not known" : `floor ${row.floor.value}`;
  const other = row.otherFallback > 0 ? `, ${row.otherFallback} other fallback` : "";
  return `${row.use}/${row.question}: ${row.asked} asked, ${percent(row.underFloorShare)} under ${floor}, mean ${figure(row.meanConfidence)}, median ${figure(row.medianConfidence)}${other}`;
}

/**
 * The rows over the line, as `use/question`: the names the chairman is shown.
 * @param reading the confidence reading of the window
 * @param line the line a row must be over
 */
export function questionsOverTheLine(reading: ConfidenceReading, line = LOW_CONFIDENCE_LINE): string[] {
  return reading.rows
    .filter((row) => row.asked >= line.minDecisions && row.underFloorShare > line.share)
    .map((row) => `${row.use}/${row.question}`);
}

/**
 * The messenger may flush a held digest in the same tick, so the decision is looked up by this post's key.
 * @param options the delivery, the key, the text and the time of the post
 * @param options.delivery the messenger the post goes through
 * @param options.key the key of the day's post
 * @param options.text the message
 * @param options.now the time of the post
 */
async function postThroughMessenger({ delivery, key, text, now }: { delivery: Extract<Delivery, { via: "messenger" }>; key: string; text: string; now: number }): Promise<PostResult> {
  const { provider, ledger, config = CONFIDENCE_CONFIG } = delivery;
  const messenger = createMessenger({ provider, ledger, now: () => now, config });
  const decisions = await messenger.tick([{ key, kind: POST_KIND, severity: "info", firstSeenAt: now, text }]);
  const action = decisions.find((decision) => decision.key === key)?.action ?? "none";
  if (action === "duplicate") return { posted: false, why: "already-posted" };
  const line = sentLine(ledger, key);
  if (action !== "sent" || line === undefined) return { posted: false, why: "not-sent", detail: action };
  const toChannel = line.audience === AUDIENCE.announcement && (provider.capabilities.destinations ?? 1) >= 2;
  return { posted: true, destination: toChannel ? "channel" : "chairman-chat", ref: String(line.providerMessageId), key, text };
}

/**
 * The message id the provider returned for this key, from the line the ledger wrote when it was SENT.
 * @param ledger the ledger the post went through
 * @param key the key of the day's post
 */
function sentLine(ledger: ReturnType<typeof createLedger>, key: string): Record<string, any> | undefined {
  return ledger.read().filter((line) => line.key === key && line.status === "sent").at(-1);
}

/**
 * A failed ask or a failed post THROWS and the caller says so: a post that could not tell whether the day's comment is there must not guess.
 * @param options the tracker delivery, the text and the UTC day of the post
 * @param options.delivery the tracker repository and its runner
 * @param options.text the message
 * @param options.day the UTC day of the post
 */
function postToTracker({ delivery, text, day }: { delivery: Extract<Delivery, { via: "tracker" }>; text: string; day: string }): PostResult {
  const { repo, run } = delivery;
  const marker = markerFor(day);
  const posted = rows().postMarkedIssueComment({ repo, issue: TRACKER_EPIC, marker, day, text, run });
  return posted.posted ? { posted: true, destination: "tracker-comment", ref: posted.ref, key: marker, text } : { posted: false, why: "already-posted" };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
