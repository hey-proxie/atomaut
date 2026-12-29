// @ts-check

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { after, describe, test } from "node:test";

import { acceptUpdate, chatsSeen, DROP_REASON } from "./inbound.ts";
import { CHAIRMAN, CHANNEL_ID, freshLedgerPath, GITHUB_TOKEN, GROUP_ID, harness, message, PASSWORD_LINE, scratchDirectory, STRANGER_ID, update } from "./inbound-fixture.ts";
import { readLedgerLines } from "./ledger/ledger.ts";
import type { LedgerLine } from "./ledger/ledger.types.ts";

after(() => rmSync(scratchDirectory(), { recursive: true, force: true }));

/** The escape character that starts a terminal colour code. */
const ESCAPE = "\u{1B}";

function assertPostOnlyNoted(updateId: number, text: string) {
  const run = harness();
  const handled = run.handle(channelPost(updateId, { text }));
  assert.equal(handled.action, "noted", text);
  assert.equal(inboundLines(run).length, 0, `${text}: no verdict was reached about it`);
  const written = JSON.stringify(run.lines());
  assert.ok(!written.includes(text), `${text}: the ledger holds none of it`);
  assert.ok(!written.includes("sha256"), "and no hash of it");
}

function titleRemembered(updateId: number, title: unknown) {
  const run = harness();
  run.handle(addedToChannel(updateId, { chat: { id: CHANNEL_ID, type: "channel", title } }));
  return chatsSeen(run.lines())[0].title;
}

/** The wire name is spelled out, so a rename of the line's `direction` is a change to this test and not a silent one. */
const CHAT_SEEN = "chat-seen";
const ANNOUNCEMENTS = "a11ign announcements";
const OTHER_CHANNEL_ID = -1_009_999;
const BOT = { id: 77, is_bot: true };

/**
 * The bot made an administrator of the chairman's channel, by the chairman.
 * @param id the update's id
 * @param more fields that replace the membership update's own
 */
function addedToChannel(id: number, more: Record<string, unknown> = {}) {
  return {
    update_id: id,
    my_chat_member: {
      chat: { id: CHANNEL_ID, type: "channel", title: ANNOUNCEMENTS }, from: { id: CHAIRMAN.userId, is_bot: false }, date: 1,
      old_chat_member: { status: "left", user: BOT }, new_chat_member: { status: "administrator", user: BOT }, ...more,
    },
  };
}

/**
 * A post in that channel: no `from`, which is how Telegram sends one.
 * @param id the update's id
 * @param more fields that replace the post's own
 */
function channelPost(id: number, more: Record<string, unknown> = {}) {
  return { update_id: id, channel_post: { message_id: 3, chat: { id: CHANNEL_ID, type: "channel", title: ANNOUNCEMENTS }, date: 1, text: "done", ...more } };
}

/** @param run @returns {Record<string, any>[]} */
const inboundLines = (run: ReturnType<typeof harness>): LedgerLine[] => run.lines().filter((line) => line.direction === "in");

describe("a chat notice is recorded once and never acted on (a11ign/a11ign#4743)", () => {
  test("a my_chat_member for a channel writes one chat-seen line, and no inbound message", () => {
    const run = harness();
    const handled = run.handle(addedToChannel(100));
    assert.deepEqual(handled, { action: "noted", chatId: CHANNEL_ID, recorded: true });
    assert.equal(run.lines().length, 1);
    assert.deepEqual({ ...run.lines()[0], ts: undefined }, { direction: CHAT_SEEN, chatId: CHANNEL_ID, type: "channel", title: ANNOUNCEMENTS, ts: undefined });
    assert.equal(inboundLines(run).length, 0, "nothing the ledger counts as a message was written");
    assert.deepEqual(chatsSeen(run.lines()), [{ chatId: CHANNEL_ID, type: "channel", title: ANNOUNCEMENTS }]);
  });

  test("a second update for the same chat writes none, across a post, a repeat and a restart; a different chat writes its own: the positive control", () => {
    const run = harness();
    run.handle(addedToChannel(101));
    assert.deepEqual(run.handle(channelPost(102)), { action: "noted", chatId: CHANNEL_ID, recorded: false });
    assert.equal(run.handle(addedToChannel(101)).action, "noted", "the same update id again is a notice, not a replayed message");
    run.restart();
    assert.deepEqual(run.handle(channelPost(103)), { action: "noted", chatId: CHANNEL_ID, recorded: false });
    assert.equal(run.lines().length, 1, "one chat, one line");
    assert.deepEqual(run.handle(channelPost(104, { chat: { id: OTHER_CHANNEL_ID, type: "channel", title: "another" } })), { action: "noted", chatId: OTHER_CHANNEL_ID, recorded: true });
    assert.deepEqual(chatsSeen(run.lines()).map((chat) => chat.chatId), [CHANNEL_ID, OTHER_CHANNEL_ID]);
  });

  test("a channel_post is never routed as a command, a message or a reply, and what it says is never read", () => {
    const texts = ["/stop", "approve", "ans:A", PASSWORD_LINE, GITHUB_TOKEN];
    for (const [index, text] of texts.entries()) assertPostOnlyNoted(110 + index, text);
    const control = harness().handle(update(120, { text: "approve" }));
    assert.equal(control.action, "forward", "control: the same words from the chairman as a message ARE forwarded, so 'noted' is not what every update gets");
  });

  test("a channel_post that carries the chairman's whole identity is still not a message: the update's type decides, not its fields", () => {
    const forged = { update_id: 130, channel_post: message({ text: "approve", chat: { id: CHAIRMAN.chatId, type: "private" } }) };
    const run = harness();
    const handled = run.handle(forged);
    assert.equal(handled.action === "ignore" && handled.reason, DROP_REASON.channelPost);
    assert.equal(acceptUpdate(forged, { chairman: CHAIRMAN }).ok, false);
    assert.equal(run.lines().some((line) => line.verdict === "forward"), false);
    assert.equal(chatsSeen(run.lines()).length, 0);
  });

  test("a notice is `noted` and carries no chat type, so nothing downstream can mistake it for a chat to leave", () => {
    const handled = harness().handle(addedToChannel(140));
    assert.equal(handled.action, "noted");
    assert.equal("chatType" in handled, false);
    assert.equal("reason" in handled, false);
  });

});

describe("a chat notice is recorded once and never acted on (a11ign/a11ign#4743)", () => {
  test("what is not a chat the bot was put in is dropped with the reason it always had, and writes no chat-seen line", () => {
    const left = addedToChannel(150, { new_chat_member: { status: "left", user: BOT } });
    const kicked = addedToChannel(151, { new_chat_member: { status: "kicked", user: BOT } });
    const privateChat = addedToChannel(152, { chat: { id: STRANGER_ID, type: "private" } });
    const chairmansOwn = addedToChannel(153, { chat: { id: CHAIRMAN.chatId, type: "group", title: "x" } });
    const edited = { update_id: 154, edited_channel_post: { message_id: 3, chat: { id: CHANNEL_ID, type: "channel" }, text: "x" } };
    const cases: [string, unknown, string][] = ([
      ["the bot left", left, DROP_REASON.unsupportedType], ["the bot was removed", kicked, DROP_REASON.unsupportedType],
      ["a private chat", privateChat, DROP_REASON.unsupportedType], ["the chairman's own chat called a group", chairmansOwn, DROP_REASON.unsupportedType],
      ["an edited channel post", edited, DROP_REASON.channelPost], ["no chat at all", { update_id: 155, my_chat_member: {} }, DROP_REASON.unsupportedType],
      ["a chat id that is not an integer", addedToChannel(156, { chat: { id: "-100", type: "channel" } }), DROP_REASON.unsupportedType],
      ["a chat type nobody sends", addedToChannel(157, { chat: { id: CHANNEL_ID, type: "forum" } }), DROP_REASON.unsupportedType],
    ]);
    const run = harness();
    for (const [name, input, reason] of cases) {
      const handled = run.handle(input);
      assert.equal(handled.action === "ignore" && handled.reason, reason, name);
    }
    assert.equal(chatsSeen(run.lines()).length, 0, "none of them was remembered as a chat");
    assert.equal(run.handle(addedToChannel(158)).action, "noted", "control: the clean notice, one field changed in each case above, is recorded");
  });

  test("a title is a stranger's text: control characters go, the length is Telegram's, and a non-string is null", () => {
    const titles = ([
      ["line one\nline two" + ESCAPE + "[31m", "line one line two [31m"], ["x".repeat(500), "x".repeat(128)], [42, null], [{ evil: 1 }, null], [" ".repeat(3), null], [undefined, null],
    ]);
    for (const [index, [title, expected]] of titles.entries()) assert.equal(titleRemembered(160 + index, title), expected, JSON.stringify(title)?.slice(0, 40));
  });

  test("chatsSeen reads only its own lines, the first sighting of each chat, and skips a line that is not one", () => {
    const stored = [
      { direction: "in", chatId: 1, type: "private" }, { direction: CHAT_SEEN, chatId: CHANNEL_ID, type: "channel", title: "first" },
      { direction: CHAT_SEEN, chatId: CHANNEL_ID, type: "channel", title: "renamed" }, { direction: CHAT_SEEN, chatId: "-100", type: "channel" },
      { direction: CHAT_SEEN, chatId: GROUP_ID }, { key: "row:1", status: "sent" },
    ];
    const path = freshLedgerPath("seen");
    writeFileSync(path, stored.map((line) => JSON.stringify(line)).join("\n"));
    const lines = readLedgerLines(path);
    assert.deepEqual(chatsSeen(lines), [{ chatId: CHANNEL_ID, type: "channel", title: "first" }]);
  });
});
