/** One synthetic update sent through the real inbound path, over a provider that only records. */
import { homedir } from "node:os";

import { createConverse, realQueue } from "../converse.ts";
import { createInbound } from "../inbound.ts";
import { createLedger, describeError } from "../ledger/ledger.ts";
import type { ReplyMessage } from "../replies/reply.types.ts";
import { selftestLedgerPath } from "./selftest-ledger.ts";
import type { RecordedMessage, SelftestOptions, SyntheticUpdate, SyntheticUpdateParts } from "./send.types.ts";

/** Ids no real chairman has to share: the self-test pairs with nobody, it only has to match ITSELF. */
const SYNTHETIC_CHAIRMAN = Object.freeze({ userId: 1, chatId: 1 });

/**
 * Send one synthetic update through the real path and return what happened, unjudged. `queue`, `agents` and `recorder` are for a test; left out they are the real queue, herdr's roster and
 * a fresh recorder. **Any other key in `deps` (a provider under any name) is not read.** Every other test of the path ran against fakes, which could not see a refused seat.
 * Its lines go to `selftest-ledger.jsonl` beside the chairman's, so `measure.mjs` (which reads `ledger.jsonl` only) never counts a check as a message.
 * It never queues an order itself: `converse.ts` is the one file that may name the queue, so the order goes through `createConverse` and the real port.
 * `forward` throws after writing its line when the acknowledgement cannot be sent, so the line is judged and the throw is only kept as a word.
 * @param options the parts a test may replace, all optional
 * @param options.home the home directory the ledger is under
 * @param options.env the environment, which may name the host file
 * @param options.now returns the current time in ms
 * @param options.queue the queue port, the real one when left out
 * @param options.queuePath the queue file, the port's own default when left out
 * @param options.agents returns the seats' labels and statuses, or null when the roster cannot be read
 * @param options.recorder the recording provider whose `send` is given to `converse`
 */
export async function sendSelftest({ home = homedir(), env: environment = process.env, now = Date.now, queue, queuePath, agents, recorder = createRecorder() }: SelftestOptions = {}) {
  const ledger = createLedger({ path: selftestLedgerPath(home, environment), now });
  const updateId = 1 + Math.max(0, ...ledger.read().map((line) => (Number.isSafeInteger(line.updateId) ? Number(line.updateId) : 0)));
  const port = queue ?? (await realQueue());
  const where = queuePath ?? port.defaultQueuePath?.();
  const handled = createInbound({ ledger, chairman: SYNTHETIC_CHAIRMAN }).handle(syntheticUpdate({ updateId, text: selftestText(updateId), at: now() }));
  const thrown = handled.action === "forward"
    ? await forwardKeepingThrow({ chairman: SYNTHETIC_CHAIRMAN, queuePath: where, ledger, send: recorder.send, now, agents, queue: port }, handled.accepted)
    : null;
  const line = ledger.read().findLast((candidate) => candidate.origin === "converse" && candidate.updateId === updateId) ?? null;
  return { updateId, handled: { action: handled.action, reason: "reason" in handled ? handled.reason : null }, thrown, line, recorded: recorder.sent, queue: port, queuePath: where, ledgerPath: ledger.path };
}

async function forwardKeepingThrow(wiring: Parameters<typeof createConverse>[0], accepted: Parameters<ReturnType<typeof createConverse>["forward"]>[0]): Promise<string | null> {
  const converse = createConverse(wiring);
  try {
    await converse.forward(accepted);
    return null;
  } catch (error) {
    return describeError(error);
  }
}

/**
 * An update shaped as Telegram's `getUpdates` entry, from the synthetic chairman.
 * @param options the update's parts
 * @param options.updateId the id the update carries
 * @param options.text the words of the message
 * @param options.at when the message was sent, in ms
 */
export function syntheticUpdate({ updateId, text, at }: SyntheticUpdateParts): SyntheticUpdate {
  const { userId, chatId } = SYNTHETIC_CHAIRMAN;
  return { update_id: updateId, message: { message_id: updateId, from: { id: userId, is_bot: false, first_name: "selftest" }, chat: { id: chatId, type: "private" }, date: Math.floor(at / 1000), text } };
}

/**
 * The words the seat reads: synthetic first, and a request to do nothing at all.
 * @param runId the run's number, which the words carry
 */
export function selftestText(runId: number): string {
  return `SYNTHETIC SELF-TEST ${runId}, NOT THE CHAIRMAN: atomaut messaging:selftest is checking the path from his chat to you. Take no action, send nothing to the chat and answer nobody; end your turn at once.`;
}

/** The recording provider: what the chairman WOULD have received, in an array. Its `send` is the only one `runSelftest` gives `converse`. */
export function createRecorder() {
  const sent: RecordedMessage[] = [];
  return {
    sent,
    async send({ text, replyTo }: ReplyMessage) {
      const messageRef = `selftest-${sent.length + 1}`;
      sent.push({ messageRef, text, replyTo });
      return { messageRef };
    },
  };
}
