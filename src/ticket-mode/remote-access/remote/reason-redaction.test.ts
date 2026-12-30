import assert from "node:assert/strict";
import { test } from "node:test";

import { redact } from "./reason-redaction.ts";

const KEY = "b".repeat(48);

test("redact keeps the last line, cuts anything shaped like a key or a token, and stays short", () => {
  assert.equal(redact(`first\nsecond ${KEY} third\n\n`), "second [redacted] third");
  assert.equal(redact("ghp_" + "a1".repeat(18)), "[redacted]");
  assert.equal(redact("channel_setup_fwd_listener_tcpip: x"), "channel_setup_fwd_listener_tcpip: x", "a long word with no digit is not a key");
  assert.equal(redact("y ".repeat(400)).length, 300);
});
