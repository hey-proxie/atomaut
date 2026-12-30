import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { after, describe, test } from "node:test";

import { CHANNEL_ID, freshLedgerPath, GROUP_ID, scratchDirectory } from "../inbound-fixture.ts";
import { readLedgerLines } from "../ledger/ledger.ts";
import { chatsSeen } from "./chat-notices.ts";

after(() => rmSync(scratchDirectory(), { recursive: true, force: true }));

/** The wire name is spelled out, so a rename of the line's `direction` is a change to this test and not a silent one. */
const CHAT_SEEN = "chat-seen";

describe("a chat notice is recorded once and never acted on (a11ign/a11ign#4743)", () => {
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
