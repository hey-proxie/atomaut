/**
 * The shared fixtures of the inbound tests: the chairman and the ids around them, the update and button-press shapes, and a harness over a fresh ledger file in one scratch directory.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { createInbound } from "./inbound.ts";
import type { Accepted, Handled } from "./inbound.types.ts";
import { DROP_REASON } from "./inbound/drop-reason.ts";
import { createLedger, readLedgerLines } from "./ledger/ledger.ts";

/**
 * The scan of the module graph in the brand test imports modules that reach the project's declaration when they load, so it must be findable, because the acceptance row runs the two test files in separate processes.
 */
const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.ATOMAUT_HOST && existsSync(HOST_FILE)) process.env.ATOMAUT_HOST = HOST_FILE;

export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
export const STRANGER_ID = 9001;
export const GROUP_ID = -1_001_234;
export const CHANNEL_ID = -1_005_678;
/** The fixtures that look like credentials are assembled from parts, because this repository is public. */
export const GITHUB_TOKEN = ["gh", "p_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
export const PRIVATE_KEY_HEADER = ["-----BEGIN ", "RSA PRIVATE", " KEY-----"].join("");
export const PASSWORD_LINE = "password: hunter2";

const ledgerCounter = { next: 0 };

/**
 * @param id the update's id
 * @param more fields that replace the message's own
 */
export function update(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, message: message(more) };
}

/** @param [more] a message from the chairman in their own private chat; `more` overrides fields */
export function message(more: Record<string, unknown> = {}) {
  return { message_id: 7, from: { id: CHAIRMAN.userId, is_bot: false }, chat: { id: CHAIRMAN.chatId, type: "private" }, text: "why did the merge queue stall?", ...more };
}

/**
 * A button press under one of the bot's messages.
 * @param id the update's id
 * @param more fields that replace the press's own
 */
export function press(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, callback_query: { id: "cbq-1", from: { id: CHAIRMAN.userId }, data: "ans:A", message: message({ text: "row 2885 needs you" }), ...more } };
}

/**
 * The value a handled update minted, for a test that expects the update to be forwarded. Throws, naming the action it had, when it was not forwarded.
 * @param handled what `handle` returned
 * @returns the minted value
 */
export function mintedOf(handled: Handled): Accepted {
  if (handled.action !== "forward") throw new Error(`the update was not forwarded: its action was ${handled.action}`);
  return handled.accepted;
}

/** An inbound over a fresh ledger file. `restart()` is a NEW process over the SAME file. */
export function harness() {
  const path = freshLedgerPath("ledger");
  let at = Date.parse("2026-10-02T10:00:00Z");
  const ledger = () => createLedger({ path, now: () => at += 1000 });
  let inbound = createInbound({ ledger: ledger(), chairman: CHAIRMAN });
  return { path, lines: () => readLedgerLines(path), raw: () => readFileSync(path, "utf8"), handle: (u: unknown) => inbound.handle(u), restart() { inbound = createInbound({ ledger: ledger(), chairman: CHAIRMAN }); } };
}

/** @param stem the name's start @returns a ledger path in the scratch directory that no other test has used: `<stem>-<n>.jsonl` */
export function freshLedgerPath(stem: string): string {
  ledgerCounter.next += 1;
  return join(scratchDirectory(), `${stem}-${ledgerCounter.next}.jsonl`);
}

const scratch = { root: undefined as string | undefined };

/** The scratch directory of this run, made on first use, so that loading this module makes nothing. */
export function scratchDirectory(): string {
  scratch.root ??= mkdtempSync(join(tmpdir(), "messaging-inbound-"));
  return scratch.root;
}

/** The five cases of the done-when, each the clean update with one thing changed. */
export const FIVE: [string, unknown, string][] = ([
  ["another user id", update(10, { from: { id: STRANGER_ID }, chat: { id: STRANGER_ID, type: "private" } }), DROP_REASON.wrongUser],
  ["the right user in a group", update(11, { chat: { id: GROUP_ID, type: "group" } }), DROP_REASON.notPrivateChat],
  ["an edited message", { update_id: 12, edited_message: message({ text: "edited" }) }, DROP_REASON.edited],
  ["a forward", update(13, { forward_origin: { type: "user", date: 1 } }), DROP_REASON.forwarded],
  ["a channel post", { update_id: 14, channel_post: message({ from: undefined, chat: { id: CHANNEL_ID, type: "channel" } }) }, DROP_REASON.channelPost],
]);
