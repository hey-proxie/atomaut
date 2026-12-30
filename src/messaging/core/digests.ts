/**
 * THE DIGESTS: what the hourly cap held back, sent together once the hour has room, the asks to the chairman's chat and the announcements to their own destination.
 */

import { composeAnnouncementDigest, composeDigest } from "../answers/digest-text.ts";
import { inFormFor } from "../answers/spoken.ts";
import type { Decision, DigestSend, Effects, EventRead, HeldEntry } from "../core.types.ts";
import { STATUS } from "../ledger/ledger.ts";
import { AUDIENCE } from "../providers/provider-contract/audience.ts";
import { attemptSend } from "./attempt-send.ts";
import { kindOf } from "./config.ts";

const DIGEST_KEY_PREFIX = "digest:";

export const isAnnouncement = ({ config }: Effects, read: EventRead): boolean => "event" in read && config.kinds[read.event.kind]?.audience === AUDIENCE.announcement;

export const heldAnnouncements = (context: Effects): HeldEntry[] => heldEntries(context).filter((entry) => entry.audience === AUDIENCE.announcement);

/** Whether a digest of `held` goes now. Each asks the `limiter` for room itself, just before it is sent: without it the digest would be written `digested`, as an event is. */
const hasRoomFor = ({ limiter }: Pick<Effects, "limiter">, held: HeldEntry[]): boolean => held.length > 0 && limiter.hasHourlyRoom();

/**
 * Sends the digest of the asks the hourly cap held back, one line each, to the chairman's chat, once the hour has room for it.
 * @param context the messenger's effects
 */
export async function flushAsks(context: Effects): Promise<Decision[]> {
  const held = heldEntries(context).filter((entry) => entry.audience !== AUDIENCE.announcement);
  if (!hasRoomFor(context, held)) return [];
  const key = `${DIGEST_KEY_PREFIX}${new Date(context.now()).toISOString()}`;
  return [await sendDigest(context, { key, audience: AUDIENCE.ask, text: composeDigest(held, context.maxText), covered: held })];
}

/**
 * Sends held announcements whole to their own destination, once the hour has room. Those that do not fit stay pending for the next digest. The line keeps what each entry
 * said, for the audit to read: an announcement that asks is flagged however it went out.
 * @param context the messenger's effects
 */
export async function flushAnnouncements(context: Effects): Promise<Decision[]> {
  const held = heldAnnouncements(context);
  if (!hasRoomFor(context, held)) return [];
  const key = `${DIGEST_KEY_PREFIX}${AUDIENCE.announcement}:${new Date(context.now()).toISOString()}`;
  const { text, covered } = composeAnnouncementDigest(held, context.maxText);
  const parts = covered.map((entry) => ({ key: entry.key, text: entry.text }));
  return [await sendDigest(context, { key, audience: AUDIENCE.announcement, text, covered, parts })];
}

/** What waits for a digest, in the order of the `state` fold. A line that names no audience takes the one its key's kind declares in `config`; one with neither goes with the asks. */
function heldEntries({ state, config }: Effects): HeldEntry[] {
  return state.entries().flatMap(([key, { pending }]) => (pending === null ? [] : [{ ...pending, key, audience: pending.audience ?? config.kinds[kindOf(key)]?.audience }])).toArray();
}

/**
 * Sends one digest, silent only when the kind of every entry it holds is.
 * @param context the messenger's effects
 * @param digest the ledger key, the audience, the text and the entries the text holds
 * @param digest.key the digest's ledger key
 * @param digest.audience who it goes to
 * @param digest.text the message
 * @param digest.covered the entries the message holds
 * @param digest.parts what each entry of an announcements' digest said
 */
async function sendDigest(context: Effects, { key, audience, text, covered, parts }: DigestSend): Promise<Decision> {
  const silent = covered.every((entry) => context.config.kinds[kindOf(entry.key)]?.silent === true);
  const message = inFormFor(context.provider.capabilities, { text, silent, audience });
  const { status } = await attemptSend(context, message, { key, extra: { kind: "digest", covers: covered.map((entry) => entry.key), audience, ...(parts !== undefined && { parts }) } });
  return { key, action: status === STATUS.sent ? "digest-sent" : `digest-${status}` };
}
