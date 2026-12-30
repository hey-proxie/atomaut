/**
 * Shared fixture for the listen tests: the listener's modules, loaded once the project's declaration is findable, the chairman and the messages the tests send, a scratch
 * folder, the GitHub writer that is never asked, and the recorders the ports that leave the process write to.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import type { QueuePort } from "../converse.types.ts";
import type { Handled } from "../inbound.types.ts";
import type { Accepted } from "./listen-fixture.test.support.types.ts";


/** The listener's own imports read the project's declaration, so it must be findable before the first of them runs. */
const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.ATOMAUT_HOST && existsSync(HOST_FILE)) process.env.ATOMAUT_HOST = HOST_FILE;

export const { retryUndeliveredNotices, startNoticeRetries, NOTICE_MAX_TRIES, main, ROOM_CHAIRMAN, roomChairman } = await import("../listen-program.ts");
export const { clearKeyboardOf, createForwarder } = await import("./forwarder.ts");
export const { tellingWhenUndelivered } = await import("./undelivered.ts");
export const { verifyingReaders } = await import("./github-access.ts");
export const { EXIT, USAGE } = await import("./exit-codes.ts");
export const { RESTART_NOTE_FILE, RESTARTING_FOR_RELEASE } = await import("../watch/release-watch.ts");
export const { createConverse, notReached } = await import("../converse.ts");
export const { createInbound } = await import("../inbound.ts");
export const SOURCE = readFileSync(fileURLToPath(new URL("../listen-program.ts", import.meta.url)), "utf8");
export const { createLedger, readLedgerLines } = await import("../ledger/ledger.ts");
export const { defaultLedgerPath } = await import("../ledger/state.ts");
export const { createVoiceProvider } = await import("../../../plugins/voice/index.ts");
export const { voiceSettings } = await import("../../../plugins/voice/settings.ts");
export const { realProcesses } = await import("../../../plugins/voice/seams.ts");
export const { createFakeProvider } = await import("../providers/fake-provider.ts");
export const { createIntentHandler } = await import("../intent.ts");
export const { checkMessage } = await import("../ledger/record-program.ts");
export const { verifyApproval } = await import("../session-queue/approval.ts");
export const { TICKET_ONLY_CHECKOUT } = await import("../config.ts");

export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
/** The message id of a request the organisation sent: a reply to it is an answer, and a reply to anything else is conversation. */
export const REQUEST_MESSAGE = 501;

export const scratch = mkdtempSync(join(tmpdir(), "messaging-listen-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A new empty directory that holds no project; it goes with `scratch` when the file ends. */
export const directoryWithoutProject = () => mkdtempSync(join(scratch, "no-project-"));
const directoryCounter = { next: 0 };

/**
 * @param id the update's id
 * @param text the words the chairman sent
 * @param replyTo the message the chairman replied to, when there is one
 */
export const messageUpdate = (id: number, text: string, replyTo?: number) => ({
  update_id: id,
  message: { message_id: 900 + id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text, ...(replyTo !== undefined && { reply_to_message: { message_id: replyTo } }) },
});
export const pressUpdate = (id: number) => ({
  update_id: id, callback_query: { id: `cbq-${id}`, from: { id: CHAIRMAN.userId }, data: "ans:A", message: { message_id: REQUEST_MESSAGE, chat: { id: CHAIRMAN.chatId, type: "private" } } },
});

const refused = async () => { throw new Error("no row is read for an update that answers nothing"); };
/** A queue port whose module will not load: the forward that goes to it must be told, not dropped. */
export const queueWillNotLoad = async () => { throw new Error("the queue would not load"); };
/** A GitHub that has no request the chairman's updates could answer, so `answers` calls a plain message not-an-answer and a press unresolvable. */
export const github = { readRow: refused, comment: refused, removeLabel: refused, addLabel: refused };
export const environment = { GH_CONFIG_DIR: "/nowhere" };

/**
 * @param inbound the core that accepts the update
 * @param update the chat update as the provider delivers it
 * @returns the value the core minted for it
 */
export function mint(inbound: ReturnType<typeof createInbound>, update: unknown): Accepted {
  const handled = inbound.handle(update);
  assert.equal(handled.action, "forward", `the core did not forward ${JSON.stringify(update)}`);
  return acceptedOf(handled);
}

/**
 * @param readers what `verifyingReaders` built, or undefined for a checkout with none
 * @returns the readers, which a walk-through test needs
 */
export function requiredReaders<T>(readers: T | undefined): T {
  if (readers === undefined) throw new TypeError("the walk-through readers were not built");
  return readers;
}

export function acceptedOf(handled: Handled): Accepted {
  if (handled.action !== "forward") throw new TypeError(`not forwarded: ${handled.action}`);
  return handled.accepted;
}

/** @returns a fresh ledger file and the real core over it */
export function core() {
  const path = join(scratch, `ledger-${nextDirectory()}.jsonl`);
  const ledger = createLedger({ path, now: () => 1_700_000_000_000 });
  return { ledger, inbound: createInbound({ ledger, chairman: CHAIRMAN }), path };
}

/** @returns a number no earlier call returned, for a folder of this test's own */
export function nextDirectory(): number {
  directoryCounter.next += 1;
  return directoryCounter.next;
}

const STANCE: QueuePort["STANCE"] = { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" };

/** The queue port as a recorder: every call is kept, and it says QUEUED as the real one does. */
export function recordingQueue() {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    port: {
      EXIT: { OK: 0, REFUSED: 1, QUEUED: 2 }, STANCE, attributed: (text: string) => text,
      handoffId: () => "handoff/liaison/recorded", readHandoffs: () => [{ id: "handoff/liaison/recorded", session: "liaison", prompt: "" }],
      run: () => "", NOT_QUEUED_PREFIX: "NOT PROMPTED, AND NOT QUEUED: ",
      promptOrQueue(order: Record<string, unknown>) { calls.push(order); return 2; },
    },
  };
}
