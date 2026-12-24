/**
 * The records an order leaves once it has gone: the line of a direct delivery beside the queue, and the failure-ledger class of every order queued or delivered.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { FAILURE_LEDGER_FILE, UNCLASSIFIED_KIND, UNIDENTIFIED_CALLER_KIND, recordFailure } from "../failures/failure-ledger.ts";

/** The record of what was DELIVERED, beside {@link queueHandoff}'s record of what is WAITING (#2500). */
export const DIRECT_RECORD_FILE = "prompt-session-direct";

/** How much of the order a direct record keeps: enough to tell which order it was, not a second copy of it. */
const DIRECT_RECORD_PROMPT_CHARS = 300;

/** `Class: main-red`, alone on a line. A kebab-case key only: the key becomes a ledger field, and anything else is not a class. */
const CLASS_TOKEN = /^[ \t]*Class:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/im;

/**
 * The order's identity in the ledger: the addressee, when, and a digest of the text, so two orders to one session are two events and the text itself is not copied.
 * @param label the seat the order is for
 * @param text the order's text, which is hashed and not copied
 * @param now the time the order was recorded, in milliseconds
 */
const orderRef = (label: string, text: string, now: number): string => `${label}/${now}-${createHash("sha1").update(text).digest("hex").slice(0, 8)}`;

export type LedgerIo = { append?: typeof appendFileSync; report?: (line: string) => void };

/**
 * APPEND ONE LINE SAYING AN ORDER WENT STRAIGHT TO AN IDLE SESSION (#2500). Returns whether it was written.
 *
 * Only the queued path used to leave a record, so an order that WAS sent read as one that never was: #2494
 * grepped the ledger for a reviewer's prompts, found none, and took nobody-asked from a file that was
 * silent by construction. The receiver's own transcript was the only witness, and it is swept.
 *
 * A SEPARATE FILE, NEVER A LINE IN THE QUEUE. A line shaped like a queue entry (`id`, `session`, `prompt`,
 * `queuedAt`) would be read by `readHandoffs` as an order still waiting and delivered AGAIN, and a
 * per-PR reviewer or spawned engineer is cleared before every order (#2483), so the second delivery wipes
 * the work the first started.
 *
 * A FAILED APPEND DOES NOT FAIL THE DELIVERY: the order has gone, and reporting it lost would send the
 * author back to retrying, which #1966 says never to do. The loss of the record is one stderr line.
 *
 * @param queuePath the handoff queue's path; the record lands in its directory
 * `decision` IS THE SENDER'S DECLARATION AT THE MOMENT OF DELIVERY (#3562): a line written before it existed has none, and a reading of how many wakes and clears
 * an FYI caused could only be bounded from above by every direct delivery to a lead seat. Absent is "not recorded", never "an FYI".
 *
 * `live` marks an order typed into a working seat (HEY-69), and is left out of every other line.
 *
 * @param order the line to record
 * @param order.label the seat the order went to
 * @param order.text the order's text, of which only its first characters are kept
 * @param order.sender the session that asked, or null
 * @param order.cleared whether the seat's context was cleared before the prompt
 * @param order.decision whether the sender declared a decision
 * @param order.live true when the order was typed into a working seat
 * @param order.now the time the order was sent, in milliseconds
 */
export function recordDirectDelivery(queuePath: string, { label, text, sender, cleared, decision, live, now = Date.now() }: { label: string; text: string; sender: string | null; cleared: boolean; decision?: boolean; live?: boolean; now?: number; }): boolean {
  const path = directRecordPath(queuePath);
  const line = { session: label, sender, sentAt: now, prompt: text.slice(0, DIRECT_RECORD_PROMPT_CHARS), cleared, decision, live };
  return appendDirectLine({ label, path, line });
}

function appendDirectLine({ label, path, line }: { label: string; path: string; line: object; }): boolean {
  try {
    appendLineTo(path, line);
    return true;
  } catch (err: any) {
    process.stderr.write(`the order to ${label} WAS delivered, but its record could not be written to ${path} `
      + `(${String(err?.message ?? err).split("\n")[0].slice(0, 120)}). Do not send it again.\n`);
    return false;
  }
}

function appendLineTo(path: string, line: object): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
}

/**
 * @param queuePath the handoff queue's path
 */
export function directRecordPath(queuePath: string): string {
  return `${dirname(queuePath)}/${DIRECT_RECORD_FILE}`;
}

/**
 * Record an order that was queued or delivered. NEVER THROWS and never changes the exit code: a refused append is one stderr line (`recordFailure` reports it), and the order has gone.
 * (There is no `chairman-correction` here: the host runs every session as one uid and carries no root-owned file naming the chairman, so nothing an agent cannot write authenticates a caller; see `FAILURE_KINDS`.)
 * @param queuePath the handoff queue's path, beside which the ledger lives
 * @param order the order that was queued or delivered
 * @param order.label the seat it is for
 * @param order.text the order's text
 * @param order.sender the session that asked, or null
 * @param order.now the time the order was recorded, in milliseconds
 * @param order.io where the ledger is written, replaced by a test
 */
export function recordOrder(queuePath: string, { label, text, sender, now, io }: { label: string; text: string; sender: string | null; now: number; io: LedgerIo }): void {
  const ref = orderRef(label, text, now);
  for (const classKey of orderKeys(text, sender)) recordFailure({ logPath: failureLedgerPath(queuePath), classKey, ref, now, ...io });
}

/**
 * The ledger keys an order is recorded under: its class, and `unidentified-caller-order` when {@link resolveSender} found no session (the measurable proxy for a chairman-session correction).
 * @param text the order's text, read for its class
 * @param sender the session that asked, or null
 */
export function orderKeys(text: string, sender: string | null): string[] {
  return sender === null ? [orderClass(text), UNIDENTIFIED_CALLER_KIND] : [orderClass(text)];
}

/**
 * PURE. The class the order declares, or `unclassified` (#4452). THE TOKEN IS THE SENDER'S WORD AND NOTHING MORE: `chairman-correction` is a key for a caller AUTHENTICATED as the
 * chairman, so an order that names it (or any other seeded key it has no business choosing for itself) is `unclassified`, not that. Identity is never self-declared.
 * @param text the order's text, read for its class token
 */
export function orderClass(text: string): string {
  const key = CLASS_TOKEN.exec(text)?.[1];
  return key === undefined || key === "chairman-correction" || key === UNIDENTIFIED_CALLER_KIND ? UNCLASSIFIED_KIND : key;
}

/**
 * Where an order's class is recorded, beside the queue as the direct record is (the gate's recorders write `<stateDir>/failure-ledger`, and the queue lives in that directory).
 * @param queuePath the handoff queue's file, whose directory holds the ledger
 */
export function failureLedgerPath(queuePath: string): string {
  return `${dirname(queuePath)}/${FAILURE_LEDGER_FILE}`;
}
