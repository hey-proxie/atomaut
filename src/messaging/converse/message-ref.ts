/**
 * How the ledger names a chairman's message, whichever kind of provider it came from.
 */

import type { HeardFrom } from "../converse.types.ts";
import type { Accepted } from "../inbound.types.ts";

/** The ledger ref of `accepted`: Telegram's `message_id`, or `event-<id>` for an `InboundEvent`, so that the two never name each other. */
export const inboundRef = (accepted: Accepted): string => (accepted.from === undefined ? String(accepted.messageId) : `event-${accepted.updateId}`);

/** What a later ledger line about `accepted` adds to say it was heard from a provider's identity: nothing for Telegram's. */
export const heardFrom = (accepted: Accepted): HeardFrom => (accepted.from === undefined ? {} : { from: accepted.from });
