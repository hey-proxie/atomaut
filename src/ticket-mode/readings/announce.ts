// @ts-check
/**
 * Telling the chairman a reading (A11-548): each valid reading is sent ONCE through the messenger as a silent announcement, the way `decision-confidence-post.ts` sends its daily reading: kind `summary`, audience `announcement`, which
 * the Telegram provider routes to the announcements channel (`messaging.announcementsFile`), and a key the ledger dedupes by, `summary:reading:<name>:<period>`. A period read a second time (the board reads hourly, and a project may
 * publish a week's reading more than once) sends nothing. THE MESSENGER IS BUILT HERE AND NOT SHARED with that file, whose own extraction is its follow-up.
 *
 * IT IS TOLD, NEVER ASKED. The text carries no `?` and ends {@link NOTHING_ASKED}; the kind declares its audience in {@link READING_CONFIG}, in this file where a reader meets it.
 *
 * THE MESSAGING MODULES ARE LOADED WHEN A READING IS TO BE TOLD, NOT WHEN THIS FILE IS: the messenger reaches `project-config.ts`, which resolves the project's checkout as it loads and throws on a host that declares no project, and
 * a board that starts no reviewer must not load it (`serve-ticket-only-config.e2e.test.ts`). A host with no checkout (an empty text) loads none of them.
 *
 * NOTHING HERE STOPS THE BOARD. Messaging that is not configured or is switched off, a declaration or a secret file that is refused, and a provider that fails are each ONE LOG LINE, and the readings' misses are still judged
 * (`sweep.ts`): needs-attention does not depend on Telegram.
 */
import { homedir } from "node:os";

import type { MessagingOn } from "../../messaging/config.types.ts";
import type { messagingProvider } from "../../messaging/providers/plugin.ts";
import { AUDIENCE } from "../../messaging/providers/provider-contract/audience.ts";
import type { AnnounceSeams, Declaration, Messaging, MessengerDecision, OnRefusal, Sending } from "./announce.types.ts";
import type { Reading } from "./reading.ts";

/** The existing kind the announcement rides on: `summary` is the one silent kind, is never reminded and has no hold-down. */
export const READING_KIND = "summary";
/** THE DECLARATION: this kind is for the chairman to be told. Overridden to `ask` in the test, which is what shows the destination assertions bite. */
export const READING_CONFIG = Object.freeze({ kinds: Object.freeze({ [READING_KIND]: Object.freeze({ audience: AUDIENCE.announcement }) }) });
/** The last line of every announcement. */
export const NOTHING_ASKED = "Told, not asked: nothing here needs an answer.";

/** The ledger key of a reading: one announcement for each `name` and `period`. */
export const readingKey = ({ name, period }: Pick<Reading, "name" | "period">): string => `${READING_KIND}:reading:${name}:${period}`;

/** The lines said for a reading already, for a board that runs for days: a line is said once for each reading and reason. */
const saidAlready = new Set<string>();
const WEEK_DAYS = 7;
const DAY_DAYS = 1;
const SENT = new Set(["sent", "duplicate"]);

/**
 * Tell the chairman each of `readings`, once, through `seams`, and answer the ledger keys of those that are told now or were told before. Nothing is sent when messaging is not configured or is switched off, and a failure to build the
 * provider or to send is a log line: this never rejects. The ledger decides what is already told, so a reading read again sends nothing; a caller that holds the answer need not ask again.
 */
export async function announceReadings(readings: readonly Reading[], seams: AnnounceSeams): Promise<ReadonlySet<string>> {
  if (readings.length === 0) return new Set();
  return tellOrSayFailure(readings, seams);
}

/**
 * `tellAll`, and a failure of it is one line through `seams`, with no set of keys told.
 * @param readings the readings to tell
 * @param seams what the announcer reads and writes beside the messenger
 */
async function tellOrSayFailure(readings: readonly Reading[], seams: AnnounceSeams): Promise<ReadonlySet<string>> {
  try {
    return await tellAll(readings, seams);
  } catch (error: unknown) {
    seams.say(`readings: could not tell the chairman ${readings.map(readingKey).join(", ")}: ${Error.isError(error) ? error.message : String(error)}`);
    return new Set<string>();
  }
}

/** Send `readings` when the declaration of `seams` has messaging on, and answer the keys told; else say, for each, that it was not sent, and why. */
async function tellAll(readings: readonly Reading[], seams: AnnounceSeams): Promise<ReadonlySet<string>> {
  const messaging = seams.checkout === "" ? null : await loadMessaging();
  const declared = declarationOf(seams, messaging);
  if (declared.config !== null) return sendThrough(declared.config, readings, { seams, messaging: declared.messaging });
  notSent(readings, seams, declared.why);
  return new Set();
}

/** The messaging modules a reading is told with, loaded together. */
export async function loadMessaging() {
  const [config, refusal, core, ledger, plugin, secret, state] = await Promise.all([
    import("../../messaging/config.ts"), import("../../messaging/config/refusal.ts"), import("../../messaging/core.ts"), import("../../messaging/ledger/ledger.ts"),
    import("../../messaging/providers/plugin.ts"), import("../../messaging/providers/secret.ts"), import("../../messaging/ledger/state.ts"),
  ]);
  return { config, refusal, core, ledger, plugin, secret, state };
}

/** The project's messaging declaration when it is on, or why it is not, from the `seams` and the loaded `messaging` modules (null for none, when there is no checkout): no checkout to read it from, a declaration that is refused, or messaging not configured or switched off. A failure that is none of these THROWS. */
function declarationOf(seams: AnnounceSeams, messaging: Messaging | null): Declaration {
  return messaging === null ? { config: null, why: "there is no project checkout to read the messaging declaration from" } : readDeclaration(seams, messaging);
}

/** The declaration of the project checked out at `checkout`, read with the secrets' `home` as `messaging`'s config module says. */
function readDeclaration({ checkout, home }: AnnounceSeams, messaging: Messaging): Declaration {
  try {
    const config = messaging.config.readMessagingConfig(checkout, { home });
    return config.enabled ? { config, messaging } : { config: null, why: "messaging is not configured or is switched off" };
  } catch (error) {
    return refusedDeclaration(error, messaging);
  }
}

/** Why a declaration was refused, when `error` is its refusal (of the refusal module of `messaging`); any other failure THROWS. */
function refusedDeclaration(error: unknown, messaging: Messaging): Declaration {
  if (!(error instanceof messaging.refusal.MessagingConfigRefusalError)) throw error;
  return { config: null, why: `the messaging declaration was refused: ${error.message}` };
}

/** One line, through `seams`, for each of `readings`: that it was not sent, and `why`. */
function notSent(readings: readonly Reading[], seams: AnnounceSeams, why: string): void {
  for (const reading of readings) sayOnce(seams, readingKey(reading), `readings: ${readingKey(reading)} was not sent: ${why}`);
}

/** Send each of `readings` through the provider `config` names, say through the seams of `sending` the ones that did not go out and were not already told, and answer the keys of the rest. */
async function sendThrough(config: MessagingOn, readings: readonly Reading[], sending: Sending): Promise<ReadonlySet<string>> {
  const provider = await providerOf(config, readings, sending);
  if (provider === null) return new Set();
  const { seams: { now, home = homedir(), env: environment = process.env, config: kinds = READING_CONFIG }, messaging: { core, ledger, state } } = sending;
  const messenger = core.createMessenger({ provider, ledger: ledger.createLedger({ path: state.defaultLedgerPath(home, environment), now }), now, config: kinds });
  const events = readings.map((reading) => eventOf(reading, now()));
  const decisions = await messenger.tick(events);
  reportUnsent(events, decisions, sending.seams);
  return new Set(decisions.filter(({ action }) => SENT.has(action)).map(({ key }) => key));
}

/** The provider `config` names, built as the `seams` and the loaded `messaging` modules of `sending` say; null, with a line for each of `readings`, when a secret file is refused. Any other failure THROWS. */
async function providerOf(config: MessagingOn, readings: readonly Reading[], { seams, messaging }: Sending): Promise<Awaited<ReturnType<typeof messagingProvider>> | null> {
  try {
    return await (seams.providerFor ?? messaging.plugin.messagingProvider)(config, { log: seams.say });
  } catch (error) {
    return refusedSecret(error, messaging, () => notSent(readings, seams, `a secret file was refused: ${(error as Error).message}`));
  }
}

/** Null after `say`, when `error` is a refused secret file of the secret module of `messaging`; any other failure THROWS. */
function refusedSecret(error: unknown, messaging: Messaging, say: OnRefusal): null {
  if (!(error instanceof messaging.secret.SecretFileRefusalError)) throw error;
  say();
  return null;
}

/** The messenger's event for `reading`, first seen at `at`. */
const eventOf = (reading: Reading, at: number): Record<string, unknown> => ({ key: readingKey(reading), kind: READING_KIND, severity: "info", firstSeenAt: at, text: renderAnnouncement(reading) });

/** Say, through `seams`, each of `events` the messenger's `decisions` say was neither sent nor already told. */
function reportUnsent(events: readonly Record<string, unknown>[], decisions: readonly MessengerDecision[], seams: AnnounceSeams): void {
  for (const { key } of events) {
    const action = decisions.find((decision) => decision.key === key)?.action ?? "none";
    if (!SENT.has(action)) sayOnce(seams, String(key), `readings: ${String(key)} was not sent (${action}); it is tried again at the next read`);
  }
}

/** Say `line` through `say` once for `key`, which is the reading it is about; `said` holds what was said already. */
function sayOnce({ said = saidAlready, say }: Pick<AnnounceSeams, "said" | "say">, key: string, line: string): void {
  if (said.has(`${key}\t${line}`)) return;
  said.add(`${key}\t${line}`);
  say(line);
}

/**
 * THE MESSAGE: `<title>, <week of> <period>`, the reading's text, and the line that says nothing is asked. Every `?` in it is removed at the end, because a label or a value is data and the one property this text must have is that
 * it asks nothing. The `reading` is the one told. PURE.
 */
export function renderAnnouncement(reading: Reading): string {
  const heading = `${titleOf(reading)}, ${spanOf(reading.cadenceDays)} ${reading.period}`;
  return [heading, reading.text.trim(), NOTHING_ASKED].join("\n\n").replaceAll("?", "");
}

/** The title of a reading: its own `title`, else its `name` with the hyphens as spaces and a capital first letter. PURE. */
export function titleOf({ name, title }: Pick<Reading, "name" | "title">): string {
  if (title !== undefined) return title;
  const words = name.replaceAll("-", " ");
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

/** What the period is called in the heading: a week when its `cadenceDays` are seven, a day when it is one, else the days from its start. PURE. */
const spanOf = (cadenceDays: number): string => (cadenceDays === WEEK_DAYS ? "week of" : (cadenceDays === DAY_DAYS ? "day of" : "period from"));
